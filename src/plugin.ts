import '@gerritcodereview/typescript-api/gerrit';
import './content';
import './toggle';

window.Gerrit?.install(plugin => {
  plugin.registerCustomComponent('sidebarTrigger', 'renderer-diff-toggle');
  plugin.registerCustomComponent('diff-content', 'renderer-diff-content');
});
