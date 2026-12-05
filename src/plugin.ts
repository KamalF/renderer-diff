import '@gerritcodereview/typescript-api/gerrit';
import './content';
import './toggle';
import {installDiagrams} from './mermaid';

window.Gerrit?.install(plugin => {
  installDiagrams();
  plugin.registerCustomComponent('sidebarTrigger', 'renderer-diff-toggle');
  plugin.registerCustomComponent('diff-content', 'renderer-diff-content');
});
