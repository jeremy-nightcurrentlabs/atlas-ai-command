import type {FileInput, Host, Proposal, Units} from '../embedded/v2/index.mjs'
import type {FeatureHost, FeatureOptions, FeatureStats, FeatureStop} from './feature.mjs'
export interface CompetitionOptions extends FeatureOptions {
  suppressRefusal?:boolean
  exhaustive?:boolean
  checkIds?:readonly string[]
  draft?:Units
  keepBest?:boolean
}
export type CompetitionHost = FeatureHost & Required<Pick<FeatureHost,'generate'>> & Pick<Host,'check'|'accept'> & {derivedCheck?:Host['check']}
export interface CandidateScore {
  strategy:'minimal'|'invariants'|'decomposition'
  state:'invalid'|'duplicate'|'invalid-report'|'regression'|'unexpected-failure'|'no-gain'|'eligible'|'refused'
  passed?:number
  advisoryPassed?:number
  advisoryTotal?:number
  missing?:number
  regressions?:number
  unexpected?:number
  changed?:number
}
export type CompetitionResult = FeatureStop | (FeatureStats & {
  status:'not-suitable'|'stale-input'|'verified'|'rejected'|'unresolved'
  reason:string
  checks:number
  finalChecks:number
  refusals:number
  baselinePassed:number
  total:number
  ranking:CandidateScore[]
  proposal:Proposal|null
  best?:Proposal & {verified:false,passed:number}
})
export declare function competeSolutions(input:FileInput & {approvedFiles?:string[]},host:CompetitionHost,options?:CompetitionOptions):Promise<CompetitionResult>
