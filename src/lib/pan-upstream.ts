/**
 * Only fixed upstreams are called by the cinema. Do not expose URLs, headers,
 * raw bodies, exception messages or OAuth credentials in diagnostics.
 */
export class PanUpstreamError extends Error {
  constructor(message:string,readonly errno?:number){super(message);this.name='PanUpstreamError'}
}
export function safeFailure(error:unknown,fallback:string){
  return error instanceof PanUpstreamError?error.message:fallback;
}
export function networkFailure(service:string,error:unknown){
  const name=error instanceof Error?error.name:'';
  return new PanUpstreamError(service+(name==='TimeoutError'||name==='AbortError'?'请求超时':'网络请求失败（DNS、TLS 或上游连接异常）'));
}
export async function upstream(url:URL,label:string,options:RequestInit={},timeout=30_000){
  let response:Response;
  try{
    response=await fetch(url.href,{...options,cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(timeout)});
  }catch(error){throw networkFailure(label,error)}
  if(response.status>=300&&response.status<400){
    await response.body?.cancel().catch(()=>{});
    throw new PanUpstreamError(label+'返回重定向（HTTP '+response.status+'），未向其他地址转发密钥');
  }
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    throw new PanUpstreamError(label+'返回 HTTP '+response.status);
  }
  try{return await response.text()}catch(error){throw networkFailure(label,error)}
}
export function haisouCode(code:unknown){
  const n=Number(code);
  const descriptions:Record<number,string>={1000:'上游内部错误',1001:'请求参数错误',1002:'资源不存在',1003:'服务繁忙',1004:'API Key 无权限或未开通接口',1005:'账户余额不足'};
  if(Number.isSafeInteger(n)&&n!==0)return new PanUpstreamError('海搜 '+(descriptions[n]||'接口返回错误')+'（code='+n+'）');
  return new PanUpstreamError('海搜响应缺少有效的搜索结果');
}
export function baiduCode(data:Record<string,unknown>,label:string){
  const code=[data.errno,data.error_code,data.error_no].map(Number).find(v=>Number.isSafeInteger(v)&&v!==0);
  if(!code&&!data.error)return;
  const type=typeof data.error==='string'&&['invalid_grant','invalid_client','invalid_request','invalid_scope','unauthorized_client','access_denied','invalid_token','expired_token','redirect_uri_mismatch','unsupported_grant_type'].includes(data.error)?data.error:'';
  let detail='';
  if(type==='invalid_client')detail='，请检查 AppKey 与 SecretKey';
  else if(type==='invalid_grant'||type==='redirect_uri_mismatch')detail='，请检查回调地址并重新授权';
  else if(code===-6||type==='invalid_scope'||type==='invalid_token')detail='，请确认网盘权限并重新授权';
  else if(code===-9)detail='，当前账号找不到该目录或文件，请核对保存位置';
  throw new PanUpstreamError(label+'被拒绝'+(code?'（errno='+code+'）':'')+(type?'（'+type+'）':'')+detail,code);
}
