// File → Run → Code Environments…: what Python, C, C++ and Rust use to run a saved file, each found on its own,
// with Choose… (a specific interpreter or compiler), Default (back to the one on PATH) and an install link when missing.
(() => {
 const api=()=>window.notemind;
 const el=(tag,props={},...kids)=>{const node=document.createElement(tag);Object.assign(node,props);node.append(...kids);return node;};
 function row(env,refresh,say,engine){
  const state=el('span',{className:'code-env-state'+(env.found?' found':' missing'),textContent:env.found?'Ready':'Not found'});
  const detail=el('div',{className:'code-env-detail'},el('code',{textContent:env.command}),env.version?el('span',{className:'code-env-version',textContent:env.version}):'');
  const actions=el('div',{className:'code-env-actions'});
  const button=(label,title,run)=>{const b=el('button',{type:'button',textContent:label,title});b.onclick=async()=>{b.disabled=true;try{await run();}catch(error){say(error.message);}finally{b.disabled=false;}};actions.append(b);return b;};
  if(!env.found&&env.install)button(env.install.label,'Install '+env.label,async()=>{const how=await api().codeEnvironmentInstall(env.id);say(how==='xcode'?'Follow the Command Line Tools installer, then choose Check Again.':'Opened the '+env.label+' download page. Choose Check Again after installing.');});
  button('Choose…','Use a specific '+env.label+(env.id==='python'?' interpreter':' compiler'),async()=>{if(await api().codeEnvironmentChoose(env.id))await refresh();});
  if(env.custom)button('Default','Use the '+env.label+' found on PATH',async()=>{await api().codeEnvironmentReset(env.id);await refresh();});
  const completion=engine?el('div',{className:'code-env-complete'+(engine.ready?'':' partial')},el('span',{className:'code-env-complete-label',textContent:'Completion'}),el('span',{textContent:engine.engine})):'';
  if(engine?.install)button('Add '+engine.install,'Install '+engine.install+' for '+env.label+' completion (rustup component add)',async()=>{say('Adding '+engine.install+'…');await api().codeCompletionInstall(engine.install);say('Added '+engine.install+'.');await refresh();});
  return el('div',{className:'code-env-row',role:'group',ariaLabel:env.label},el('div',{className:'code-env-head'},el('strong',{textContent:env.label}),el('span',{className:'code-env-exts',textContent:env.exts.join(' ')}),state),detail,completion,actions);
 }
 async function open(){
  const list=el('div',{className:'code-env-list',textContent:'Checking…'});
  const body=el('div',{className:'code-env'},el('p',{className:'code-env-intro',textContent:'Code blocks run with ▶ Run or Shift+Enter; a Notepad saved as .py, .c, .cpp or .rs runs with Run File (F5). Names complete as you type (Ctrl+Space to ask).'}),list);
  let say=()=>{};
  const refresh=async()=>{const [found,engines]=await Promise.all([api().codeEnvironments(),api().codeCompletionEngines?.().catch(()=>({}))||{}]);list.replaceChildren(...found.map(env=>row(env,refresh,text=>say(text),engines?.[env.id])));};
  const dialog=window.NoteMindNotes.dialog('Code Environments',body,[{label:'Check Again',run:refresh}]);
  const status=dialog?.querySelector?.('.notes-message');say=text=>{if(status)status.textContent=text;};
  await refresh();
 }
 window.NoteMindCodeEnvironments={open};
})();
