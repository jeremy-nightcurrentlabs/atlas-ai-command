import type {Awaitable,Example,Host,Limits,Units} from '../embedded/v2/index.mjs'
import type {FeatureOptions,FeatureHost,FeatureStats,FeatureStop} from './feature.mjs'
export interface DeriveInput {
  issue:string
  findings?:string[]
  expectedBehavior?:string
  approvedFiles?:string[]
  targets:{path:string,fn:string,arity?:number,params?:string[],
    variations?:('neighbors'|'empty'|'singleton'|'repeat'|'reverse')[]}[]
  existingChecks?:number
  controls?:{passing:Units,failing:Units}
}
export interface DeriveCall { path:string, fn:string, args:unknown[] }
/** Zero-based argument for a composed or input-relative check. Defaults to 0. */
export type Relation={on?:number} & (
  | {kind:'same'|'different',other:unknown[]}
  | {kind:'idempotent'|'permutation'|'throws'}
  | {kind:'roundtrip',inverse:string}
  | {kind:'keeps',property:'length'|'keys'|'items'}
  | {kind:'ordered',direction:'asc'|'desc',field?:string}
  | {kind:'bounds',min?:number,max?:number,field?:string}
)
export type DerivedCase=DeriveCall & {evidence?:string,rule?:number} & ({expected:unknown}|Relation)
export interface CaseSelection {received:number,kept:number,dropped:number,reasons:Record<string,number>}
export type DerivedObservation={ok:true,value:unknown}|{ok:false,threw?:boolean}
export interface DeriveHost extends FeatureHost {
  evaluate(units:Units,inputs:DeriveCall[],limits:Limits):Awaitable<DerivedObservation[]>
  approveCases?(cases:DerivedCase[],limits:Limits):Awaitable<boolean>
}
export interface DeriveOptions extends FeatureOptions {
  modelFallback?:boolean
  afterPass?:boolean
  requireEvidence?:boolean
  requirements?:boolean
  rules?:boolean
}
export interface DerivedChecks extends FeatureStats {
  selection:CaseSelection
  advisory:true
  status:'ready'
  reason:'explicit'|'approved-model'
  cases:DerivedCase[]
  ruleIds:(number|undefined)[]
  ruleGroups:(number[]|undefined)[]
  uncovered:number[]
  varied:string[]
  notes:{rule:number,reason:string}[]
  examples:Example[]
  check:Host['check']
  checkIds:string[]
  controlChecked:boolean
}
export type DeriveResult=FeatureStop|DerivedChecks|(FeatureStats & {status:'not-suitable',reason:string,
  selection?:CaseSelection,uncovered?:number[],notes?:{rule:number,reason:string}[]})
export declare function deriveChecks(input:DeriveInput,host:DeriveHost,options?:DeriveOptions):Promise<DeriveResult>
