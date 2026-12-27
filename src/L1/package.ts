export type Kind='canvas'|'board'|'pdf'|'note'|'html'|'folder'
export interface Card {id:string;kind:string;target:string;x:number;y:number;width:number;height:number}
export interface Entity {
  id:string;kind:Kind;title:string;tags:string[];parent?:string;trashed?:boolean;created?:number
  source?:string;pages?:number;content?:unknown;cards?:Card[];links?:string[][];asset?:string
}
export interface Resource {id:string;type:string;digest:string;bytes:ArrayBuffer}
export interface Package {digest:string;entities:Entity[];resources:Resource[]}
