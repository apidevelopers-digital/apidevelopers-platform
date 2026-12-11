import {createBrowserLive, BROWSER_SCOPE} from './browser-live.mjs';
export {BROWSER_SCOPE};
export function configureBrowserLab(value){
  if(value===undefined || value?.enabled===false) return Object.freeze({enabled:false});
  if(value?.enabled!==true || !['userId','tenantId'].every(k=>typeof value.owner?.[k]==='string' && value.owner[k].trim() && value.owner[k].length<=256) ||
    typeof value.worker?.call!=='function' || typeof value.worker?.stop!=='function') throw Error('BROWSER_LAB_CONFIG_INVALID');
  return Object.freeze({enabled:true,owner:Object.freeze({userId:value.owner.userId,tenantId:value.owner.tenantId}),worker:value.worker});
}
export function browserLabAccess(cfg, actor){
  return cfg.enabled && actor?.userId===cfg.owner.userId && actor?.tenantId===cfg.owner.tenantId &&
    Array.isArray(actor.scopes) && actor.scopes.includes(BROWSER_SCOPE);
}
export function createBrowserLab(cfg){
  return createBrowserLive(cfg);
}
