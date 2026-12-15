import type {Film} from '@/lib/screen';

export function FilmCredit({credit}:{credit:string}){
  if(credit==='ESO/C. Malin (christophmalin.com)')return <span className="movieCredit">ESO/C. Malin (<a
    href="https://christophmalin.com" target="_blank" rel="noreferrer">christophmalin.com</a>)</span>;
  if(credit==='ESO/ Liam Young')return <span className="movieCredit">ESO/ <a
    href="https://www.unknownfieldsdivision.com/" target="_blank" rel="noreferrer">Liam Young</a></span>;
  return <span className="movieCredit">{credit}</span>;
}
export function PictureCredits({films}:{films:Film[]}){
  const sky=films.filter(f=>f.credit?.includes('ESO'));
  if(!sky.length)return null;
  return <aside className="pictureCredits" aria-label="天文影片和图片署名">
    {sky.map(f=><span key={f.id}>《{f.title}》<FilmCredit credit={f.credit!}/></span>)}
    <a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer" target="_blank">CC BY 4.0</a>
  </aside>;
}
