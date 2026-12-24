using System;
using System.IO;
using System.IO.Pipes;
using System.Diagnostics;
using System.Drawing;
using System.Net;
using System.Net.Sockets;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;
using System.Text;

internal static class Program {
    internal static string Role, PipeName, DataPath, BasePath;
    [STAThread] static int Main(string[] args) {
        bool host=Array.IndexOf(args,"--host")>=0, stop=Array.IndexOf(args,"--stop")>=0;
        Role=host?"LootRadarHost":"LootRadar";
        string sid=WindowsIdentity.GetCurrent().User.Value;
        PipeName=Role+"-"+sid;
        BasePath=AppDomain.CurrentDomain.BaseDirectory;
        DataPath=Path.Combine(Path.GetFullPath(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)),Role,"data");
        bool acquired=false;
        var security=new MutexSecurity();
        security.AddAccessRule(new MutexAccessRule(new SecurityIdentifier(sid),MutexRights.FullControl,AccessControlType.Allow));
        using(var mutex=new Mutex(false,"Global\\"+PipeName, out acquired,security)) {
            bool owns=false;
            try {try { owns=mutex.WaitOne(0); } catch(AbandonedMutexException){owns=true;}
                if(stop) {
                    if(owns)return 0;
                    if(!Send("stop"))return 2;
                    try {owns=mutex.WaitOne(20000);}catch(AbandonedMutexException){owns=true;}
                    return owns?0:3;
                }
                if(!owns) return Array.IndexOf(args,"--background")>=0?0:(Send("open")?0:2);
                Directory.CreateDirectory(DataPath);
                Application.EnableVisualStyles();
                using(var context=new RadarContext(host,Array.IndexOf(args,"--background")>=0)){Application.Run(context);return context.Result;}
            }catch(Exception ex){MessageBox.Show("启动失败："+ex.Message,Role,MessageBoxButtons.OK,MessageBoxIcon.Error);return 1;}
            finally{if(owns)mutex.ReleaseMutex();}
        }
    }
    static bool Send(string command){
        for(int i=0;i<30;i++)try{
            using(var pipe=new NamedPipeClientStream(".",PipeName,PipeDirection.Out)){
                pipe.Connect(300);using(var writer=new StreamWriter(pipe)){writer.WriteLine(command);writer.Flush();}return true;
            }
        }catch(IOException){Thread.Sleep(100);}catch(TimeoutException){Thread.Sleep(100);}
        return false;
    }
}

internal sealed class RadarContext:ApplicationContext {
    internal int Result; readonly bool background;
    readonly NotifyIcon tray; readonly Control dispatcher; readonly bool host;
    readonly object logLock=new object(); readonly string logPath;
    Process child; bool stopping, openPending; string url; int retries,port; DateTime started;
    System.Windows.Forms.Timer health;
    volatile bool pipeStopping;
    public RadarContext(bool isHost,bool background){
        host=isHost;this.background=background;openPending=!background;
        dispatcher=new Control();var handle=dispatcher.Handle;
        string logs=Path.Combine(Path.GetDirectoryName(Program.DataPath),"logs");Directory.CreateDirectory(logs);logPath=Path.Combine(logs,"launcher.log");
        tray=new NotifyIcon();tray.Text=host?"LootRadar 本机版":"LootRadar";
        try{tray.Icon=new Icon(Path.Combine(Program.BasePath,"LootRadar.ico"));}catch{tray.Icon=SystemIcons.Application;}
        var menu=new ContextMenuStrip();menu.Items.Add("打开行情",null,delegate{Open();});
        menu.Items.Add("打开数据目录",null,delegate{Process.Start(new ProcessStartInfo(Program.DataPath){UseShellExecute=true});});
        menu.Items.Add("退出",null,delegate{Stop();});tray.ContextMenuStrip=menu;tray.DoubleClick+=delegate{Open();};tray.Visible=true;
        new Thread(PipeLoop){IsBackground=true}.Start();
        health=new System.Windows.Forms.Timer();health.Interval=1000;health.Tick+=delegate{CheckHealth();};health.Start();
        UI(delegate{try{StartChild();}catch(Exception ex){Fail(ex.Message);}});
    }
    void UI(Action action){try{if(!dispatcher.IsDisposed)dispatcher.BeginInvoke(action);}catch(InvalidOperationException){}}
    void PipeLoop(){
        while(!pipeStopping)try{
            var acl=new PipeSecurity();acl.SetAccessRuleProtection(true,false);
            acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
            using(var pipe=new NamedPipeServerStream(Program.PipeName,PipeDirection.In,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,4096,4096,acl)){
                var pending=pipe.BeginWaitForConnection(null,null);
                while(!pending.AsyncWaitHandle.WaitOne(200)){if(pipeStopping)return;}
                pipe.EndWaitForConnection(pending);
                // Bounded read prevents another process from holding the control channel indefinitely.
                byte[] buffer=new byte[32];var read=pipe.BeginRead(buffer,0,buffer.Length,null,null);
                if(!read.AsyncWaitHandle.WaitOne(2000))continue;
                string command=Encoding.UTF8.GetString(buffer,0,pipe.EndRead(read)).Trim('\uFEFF','\r','\n',' ');
                if(command=="stop")UI(Stop);else if(command=="open")UI(Open);
            }
        }catch(Exception ex){if(!pipeStopping){Log("control: "+ex.Message);Thread.Sleep(200);}}
    }
    bool PortAvailable(int candidate){try{var listener=new TcpListener(IPAddress.Loopback,candidate);listener.Start();listener.Stop();return true;}catch(SocketException){return false;}}
    void StartChild(){
        port=host?18787:8787;
        if(!PortAvailable(port)){if(host)throw new IOException("本机端口 18787 已被占用，请先退出占用程序。");port=8788;if(!PortAvailable(port))throw new IOException("端口 8787 和 8788 已被占用，请先退出占用程序。");}
        var info=new ProcessStartInfo(Path.Combine(Program.BasePath,"node.exe"),"app\\server.mjs");
        info.WorkingDirectory=Program.BasePath;info.UseShellExecute=false;info.CreateNoWindow=true;
        info.RedirectStandardInput=true;info.RedirectStandardOutput=true;info.RedirectStandardError=true;
        info.StandardOutputEncoding=Encoding.UTF8;info.StandardErrorEncoding=Encoding.UTF8;
        info.EnvironmentVariables.Clear();
        foreach(string key in new[]{"SystemRoot","WINDIR","TEMP","TMP","USERPROFILE","APPDATA","LOCALAPPDATA","PROGRAMDATA","SystemDrive"}){
            string value=Environment.GetEnvironmentVariable(key);if(value!=null)info.EnvironmentVariables[key]=value;
        }
        info.EnvironmentVariables["PATH"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"System32");
        info.EnvironmentVariables["DATA_DIR"]=Program.DataPath;info.EnvironmentVariables["HOST"]="127.0.0.1";
        info.EnvironmentVariables["PORT"]=port.ToString();info.EnvironmentVariables["RADAR_DESKTOP"]="1";
        info.EnvironmentVariables["CLIENT_BUNDLE"]="1";
        if(host){
            string config=Path.Combine(Directory.GetParent(Program.DataPath).FullName,"tunnel-host.txt");
            if(File.Exists(config))info.EnvironmentVariables["RADAR_TUNNEL_HOST"]=File.ReadAllText(config,Encoding.UTF8).Trim();
        }
        url=null;started=DateTime.UtcNow;
        var process=new Process();process.StartInfo=info;child=process;
        process.OutputDataReceived+=delegate(object sender,DataReceivedEventArgs e){
            if(e.Data==null)return;Log(e.Data);
            if(e.Data=="http://127.0.0.1:"+port)UI(delegate{if(child==process&&!stopping&&!process.HasExited){url=e.Data;tray.Text=Program.Role+" · 运行中";if(openPending)Open();}});
        };
        process.ErrorDataReceived+=delegate(object sender,DataReceivedEventArgs e){if(e.Data!=null)Log(e.Data);};
        process.Start();process.BeginOutputReadLine();process.BeginErrorReadLine();Log("started pid="+process.Id+" port="+port);
    }
    void CheckHealth(){
        if(stopping||child==null)return;
        if(child.HasExited){
            Log("exited code="+child.ExitCode);child.Dispose();child=null;url=null;
            if(retries++<2){try{StartChild();}catch(Exception ex){Fail(ex.Message);}}else Fail("服务已停止。请查看数据目录旁的 logs 文件夹，然后重新启动。");
        }else if(url==null&&(DateTime.UtcNow-started).TotalSeconds>120)Fail("服务未能在两分钟内启动。请查看数据目录旁的 logs 文件夹。");
    }
    void Open(){openPending=true;if(url==null||stopping)return;openPending=false;try{Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}catch(Exception ex){Log("browser: "+ex.Message);}}
    void Log(string line){lock(logLock)try{
        if(File.Exists(logPath)&&new FileInfo(logPath).Length>2*1024*1024){string old=logPath+".1";if(File.Exists(old))File.Delete(old);File.Move(logPath,old);}
        if(line.Length>8192)line=line.Substring(0,8192);
        File.AppendAllText(logPath,DateTime.Now.ToString("s")+" "+line+Environment.NewLine,Encoding.UTF8);
    }catch{}}
    void Fail(string message){Result=1;Log(message);if(!background)MessageBox.Show(message,Program.Role,MessageBoxButtons.OK,MessageBoxIcon.Error);Stop();}
    void Stop(){
        if(stopping)return;stopping=true;pipeStopping=true;health.Stop();url=null;
        if(child!=null){try{if(!child.HasExited){child.StandardInput.WriteLine("stop");child.StandardInput.Flush();child.StandardInput.Close();if(!child.WaitForExit(10000)){child.Kill();child.WaitForExit(3000);}}}catch(Exception ex){Log("stop: "+ex.Message);try{if(!child.HasExited){child.Kill();child.WaitForExit(3000);}}catch{}}child.Dispose();child=null;}
        tray.Visible=false;tray.Dispose();health.Dispose();dispatcher.Dispose();ExitThread();
    }
    protected override void Dispose(bool disposing){if(disposing&&!stopping)Stop();base.Dispose(disposing);}
}




