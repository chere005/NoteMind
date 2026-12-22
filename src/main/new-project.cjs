'use strict';
// New Project, from the Projects menu and the Welcome window: NoteMind's own window, never the system save dialog, which would
// keep the typed name in the system's recent files. Resolves to the new project, or null when the window is closed.
const path=require('node:path');
module.exports=function newProject({app,projectService,protect=require('./protect.cjs'),run=job=>job()}){
 const start=require('./project-folder.cjs').newProjectPath(app,projectService.home),folder=path.isAbsolute(start)?path.dirname(start):app.getPath('documents');
 return protect.newProject({name:'Project',folder},({name,folder,password})=>run(()=>password?projectService.createProtected(folder,name,password):projectService.create(path.join(folder,name+'.nmpr'))));
};
