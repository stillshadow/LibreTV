'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {PanHistory,PanShare} from '@/lib/pan-model';
import {request,msg} from './pan-request';

export function useCollection(account:string){
  const [favorites,setFavorites]=useState<PanShare[]>([]),[history,setHistory]=useState<PanHistory[]>([]);
  const [pending,setPending]=useState(''),[loading,setLoading]=useState(true);
  const [favoriteError,setFavoriteError]=useState(''),[historyError,setHistoryError]=useState('');
  const generation=useRef(0),updates=useRef(0),favoritesVersion=useRef(0),writing=useRef(false);
  const lastSave=useRef(Promise.resolve());
  const reload=useCallback(async()=>{
    const id=++generation.current,version=updates.current,fav=favoritesVersion.current;
    await Promise.all([
      request<{items:PanShare[]}>('favorites',undefined,{account}).then(({items})=>{
        if(id===generation.current&&!writing.current&&fav===favoritesVersion.current){setFavorites(items);setFavoriteError('')}
      }).catch(e=>{if(id===generation.current)setFavoriteError(msg(e))}),
      lastSave.current.then(()=>request<{items:PanHistory[]}>('history',undefined,{account})).then(({items})=>{
        if(id===generation.current&&version===updates.current){setHistory(items);setHistoryError('')}
      }).catch(e=>{if(id===generation.current)setHistoryError(msg(e))})
    ]);
    if(id===generation.current)setLoading(false);
  },[account]);
  useEffect(()=>{
    void reload();
    window.addEventListener('focus',reload);
    return()=>window.removeEventListener('focus',reload);
  },[reload]);
  async function toggle(share:PanShare){
    if(writing.current||loading)return;
    const saved=!favorites.some(item=>item.id===share.id);
    writing.current=true;setPending(share.id);
    try{
      await request('favorite',{account,share,saved});
      favoritesVersion.current++;
      setFavorites(rows=>saved?[share,...rows.filter(row=>row.id!==share.id)]:rows.filter(row=>row.id!==share.id));
      setFavoriteError('');
    }catch(e){setFavoriteError(msg(e))}
    finally{setPending('');writing.current=false}
  }
  const save=useCallback((item:Omit<PanHistory,'updated'>)=>{
    updates.current++;
    setHistory(rows=>[{...item,updated:Date.now()},...rows.filter(row=>row.id!==item.id)].slice(0,200));
    lastSave.current=lastSave.current.then(async()=>{
      await request('progress',{account,...item});setHistoryError('');
    }).catch(e=>setHistoryError(msg(e)));
    return lastSave.current;
  },[account]);
  function removeRecord(id:string){
    updates.current++;setHistory(rows=>rows.filter(row=>row.id!==id));
  }
  async function forget(id:string){
    try{
      await lastSave.current;
      await request('remove-history',{account,id});
      removeRecord(id);
    }catch(e){setHistoryError(msg(e))}
  }
  return {shelf:{favorites,pending:loading?'initial':pending,toggle},history,loading,save,forget,removeRecord,reload,favoriteError,historyError};
}
