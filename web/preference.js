import {ahp} from './seats.js';
const names=['Lower price','Closer seats','Center view'];
const pairs=[[0,1],[0,2],[1,2]];
const levels=['Equal preference','Moderate','Strong','Very strong','Extreme'];
export function compareChoices(values){
  const fields=pairs.map(([a,b],i)=>{
    const options=[9,7,5,3,1,-3,-5,-7,-9].map(n=>{
      const ratio=n>0?n:-1/n;
      const text=n===1?levels[0]:levels[(Math.abs(n)-1)/2]+' · '+names[n>0?a:b]+'';
      return '<option value="'+ratio+'" '+(values[i]===ratio?'selected':'')+'>'+text+'</option>';
    });
    return '<label>'+names[a]+' vs. '+names[b]+'<select id="pair'+i+'">'+options.join('')+'</select></label>';
  }).join('');
  return '<div class="modes" role="group" aria-label="Preference controls"><button id="simple">Sliders</button><button id="compare">Compare pairs (AHP)</button></div>'+
    '<div id="matrix" hidden>'+fields+'<div id="ratio"></div></div>';
}
export function updateComparison(root){
  const values=pairs.map((_,i)=>+root.querySelector('#pair'+i).value);
  const {weights,cr}=ahp(values);
  const ratio=root.querySelector('#ratio');
  ratio.textContent=names.map((name,i)=>name+' '+Math.round(weights[i]*100)+'%').join(' ')+' CR '+cr.toFixed(3);
  ratio.className=cr>=.1?'attention':'';
  return {values,weights,valid:cr<.1};
}
