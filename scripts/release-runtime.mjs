import {readdir} from "node:fs/promises";
import {join,basename} from "node:path";
import {buildClient} from "./build-client.mjs";

const runtimeFiles=[
  'app/server.mjs','app/http-server.mjs','app/local-store.mjs','app/data-service.mjs','app/quote-history.mjs',
  'app/storage-maintenance.mjs','app/collection-monitor.mjs','scripts/backup-market.mjs',
  'app/admin-auth.mjs','app/admin-service.mjs','app/item-overrides.mjs',
  'app/media.mjs','app/image-cache.mjs','app/http-body.mjs','app/community.css',
  'app/client-assets.mjs','app/dashboard-client.mjs','app/row-cache.mjs',
  'app/item-search.mjs','app/pinyin-pro.mjs','docs/licenses/pinyin-pro.txt','docs/pinyin-search.md',
  'app/comments-store.mjs','app/comments-service.mjs','app/comments-ui.mjs','scripts/backup-comments.mjs',
  'app/accounts-store.mjs','app/accounts-service.mjs','app/account-settings.mjs','app/mail-service.mjs',
  'app/player-password.mjs',
  'app/accounts-ui.mjs','app/account-sync.mjs','app/accounts.css','docs/accounts.md',
  'app/admin.html','app/admin.js','app/admin.css','scripts/admin-password.mjs',
  'app/dashboard.mjs','app/dashboard-transport.mjs','app/model.mjs','app/index.html','app/app.js','app/style.css',
  'app/quicklook.mjs','app/update-window.mjs','app/ui-motion.mjs','app/terminal.css',
  'app/archive.css','app/archive-crafts.css','app/archive-details.css',
  'public/favicon.svg','public/fence.webp','public/workshop-field.svg',
  'app/navigation.mjs','app/loot-priority.mjs','app/spt-rarity.mjs','app/spt-upstream.mjs','docs/spt-rarity.md',
  "app/offline-seed.mjs",
];

export async function releaseRuntime(root){
  const files=[...runtimeFiles];
  const client=await buildClient(root);
  files.push('public/client/manifest.json',...['script','style'].map(kind=>'public/client/'+basename(client[kind].path)));
  // Ship only the pinned mail dependency, including its runtime data and license.
  async function mailFiles(directory){
    for(const entry of await readdir(join(root,directory),{withFileTypes:true})){
      const file=directory+'/'+entry.name;
      if(entry.isDirectory())await mailFiles(file);else if(entry.isFile())files.push(file);
    }
  }
  await mailFiles('node_modules/nodemailer');
  return {client,files};
}
