export const tUi=(text:string,...values:unknown[])=>text.replace(/\{(\d+)\}/g,(_,i)=>String(values[Number(i)]));
export const useUiLanguage=()=>"zh-CN";
