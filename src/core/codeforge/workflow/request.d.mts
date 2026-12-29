import type {Awaitable,FileInput,Host,Limits,Proposal,Units} from '../embedded/v2/index.mjs'
import type {DeriveHost, DeriveInput, DeriveOptions, DerivedChecks, DerivedCase, DeriveCall} from './derive.mjs'
import type {FeatureStats, FeatureStop} from './feature.mjs'
/** For a masked assertion supply call={code:"assert.equal(total([2, 3]), ___)"}, expected=5. */
export interface BlindCase {call:unknown,expected:unknown,observed?:unknown}
export interface Requirement {
  rule:number
  text:string
  start:number
  end:number
  /** checked-pass describes the executed draft checks only. It is never proof of the rule. */
  status:'checked-pass'|'checked-fail'|'unchecked'|'disputed'|'not-testable'
  reason?:string
}
export interface Disagreement {
  index:number
  call:DeriveCall
  choices:{A:unknown,B:unknown}
  failedChoice?:'A'|'B'
  choice:'A'|'B'|'neither'|'unclear'|'outside'
  rule?:number
  evidence?:string
}
export interface AdvisoryRow extends Partial<BlindCase> {
  id:string
  pass:boolean
  detail?:string
  evidence?:string
  rule?:number
  source?:string|BlindCase
}
export type AdvisoryRunner=(units:Units,limits:Limits)=>Awaitable<AdvisoryRow[]>
export type RequestInput = Omit<FileInput,'onOmit'> & Omit<DeriveInput,'targets'> & {
  existingChecks:number
  targets?:DeriveInput['targets']
  advisoryChecks?:AdvisoryRow[]
  probes?:DeriveCall[]
}
export interface RequestHost extends Omit<DeriveHost,'evaluate'|'approveCases'> {
  approveCases?(cases:DerivedCase[]|DeriveCall[],limits:Limits):Awaitable<boolean>
  /** If absent the host approval callback for cases also handles bare calls. */
  approveProbes?(calls:DeriveCall[],limits:Limits):Awaitable<boolean>
  check?:Host['check']
  generate:NonNullable<DeriveHost['generate']>
  evaluate?:DeriveHost['evaluate']
  accept:Host['accept']
  prove?:Host['accept']
  runAdvisoryChecks?:AdvisoryRunner
  advisoryChecks?:AdvisoryRunner
  describeAdvisory?(id:string,limits:Limits):Awaitable<BlindCase>
}
export interface RequestOptions extends DeriveOptions {
  fromFindings?:boolean
  repairEnabled?:boolean
  keepBest?:boolean
  choice?:boolean
  alternatives?:boolean|{search:boolean}
  effort?:boolean
  thresholds?:{medium?:number,high?:number}
  draft:Units
}
export type RequestResult=FeatureStop|(FeatureStats & {
  status:'not-suitable'|'advisory-verified'|'advisory-partial'|'verified'|'rejected'|'unresolved'
  advisory?:true
  selection?:DerivedChecks['selection']
  projectRuns?:number
  projectChecks?:number
  derivedChecks?:number
  derivedFailures?:number
  reason:string
  proposal:(Proposal & {verified?:false,failedIds?:string[],undecided?:DeriveCall[]})|null
  failedIds?:string[]
  plan?:{route:'explicit'|'derive'|'host'|'alternatives'|'search'|'reuse'|'free'|'unavailable'|'insufficient-budget',needed:number,maximum:number,requested?:number}
  uncovered?:number[]
  requirements?:Requirement[]
  variedFailures?:string[]
  disagreements?:Disagreement[]
  undecided?:DeriveCall[]
  best?:Proposal & {verified:false,failedIds:string[]}
  source?:DerivedChecks['reason']|'host'|'alternatives'
  caseCount?:number
  checks?:number
  confirmations?:number
  dropped?:{id:string,phase:'initial'|'residual'|'dispute'|'missing-input'|'confirmation-limit'|'additional'}[]
  trace?:{step:'repair'|'dispute',call:number,failed?:number,repeated?:boolean,invalid?:boolean,regression?:boolean}[]
})
export declare function repairFromRequest(input:RequestInput,host:RequestHost,options:RequestOptions):Promise<RequestResult>
