// Background reads (library list, image search) should wait out transient raw-capacity pressure rather than surface it.
const isBusy=error=>error?.code==='ARCHIVE_RAW_BUSY'||/Archive raw asset capacity is busy|Archive work is busy|Document images are busy/.test(String(error?.message||''));
async function retryBusy(run,{timeoutMs=30000,stepMs=250,maxStepMs=2000,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now}={}){const deadline=now()+timeoutMs;for(let step=stepMs;;step=Math.min(maxStepMs,step*2)){try{return await run()}catch(error){if(!isBusy(error)||now()+step>deadline)throw error;await sleep(step)}}}
module.exports={isBusy,retryBusy};
