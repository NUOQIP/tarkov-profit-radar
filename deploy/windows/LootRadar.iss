; Compile through scripts/package-windows.mjs with an isolated release directory.
[Setup]
AppId={{4D262905-F078-4C90-A96C-382CFDE9568B}
AppName=塔科夫赚钱监控
AppVersion={#Release}
AppPublisher=Loot Radar
AppPublisherURL=https://github.com/NUOQIP/tarkov-profit-radar
DefaultDirName={localappdata}\Programs\LootRadar
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
WizardStyle=modern dynamic
DisableProgramGroupPage=yes
AllowNoIcons=yes
DisableWelcomePage=yes
DisableDirPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
DefaultGroupName=塔科夫赚钱监控
SetupIconFile={#Payload}\LootRadar.ico
UninstallDisplayIcon={app}\Launcher.exe
Compression=lzma2/fast
SolidCompression=yes
OutputBaseFilename=LootRadar-{#Release}-Windows-x64
OutputDir={#Artifacts}
CloseApplications=no
RestartApplications=no
UsePreviousTasks=yes

[Languages]
Name: "zh"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
WizardSelectTasks=塔科夫赚钱监控
SelectTasksDesc=安装完成后自动打开行情
SelectTasksLabel2=快捷方式和启动选项

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"
Name: "startup"; Description: "登录 Windows 后在后台运行"; Flags: unchecked

[Files]
Source: "{#Payload}\Launcher.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Payload}\*"; Excludes: "Launcher.exe"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{group}\塔科夫赚钱监控"; Filename: "{app}\Launcher.exe"; WorkingDir: "{app}"
Name: "{group}\退出塔科夫赚钱监控"; Filename: "{app}\Launcher.exe"; Parameters: "--stop"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.txt"
Name: "{autodesktop}\塔科夫赚钱监控"; Filename: "{app}\Launcher.exe"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userstartup}\LootRadar"; Filename: "{app}\Launcher.exe"; Parameters: "--background"; Tasks: startup

[Run]
Filename: "{app}\Launcher.exe"; WorkingDir: "{app}"; Flags: nowait skipifsilent

[UninstallRun]
Filename: "{app}\Launcher.exe"; Parameters: "--stop"; Flags: runhidden waituntilterminated skipifdoesntexist; RunOnceId: "StopRadar"

[Code]
procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpSelectTasks then
    WizardForm.NextButton.Caption := '一键安装';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  Result := '';
  ExtractTemporaryFile('Launcher.exe');
  if not Exec(ExpandConstant('{tmp}\Launcher.exe'), '--stop', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
    Result := '请先从系统托盘退出塔科夫赚钱监控。';
end;
