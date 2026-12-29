import type {Awaitable,FileInput,Host,Limits,Result,Trace,Units} from '../embedded/v2/index.mjs'
import type {FeatureHost,FeatureOptions,FeatureStats,FeatureStop} from './feature.mjs'

export type FailureKind='build'|'startup'|'runtime'|'browser'
export interface FailureReport {
  completed:boolean
  timedOut?:boolean
  errors:string[]
  exitCode?:number
  crashed?:boolean
  ready?:boolean
  exercised?:boolean
}
export type RecoverInput=Omit<FileInput,'onOmit'> & {kind:FailureKind,approvedFiles?:string[]}
export interface RecoverHost extends FeatureHost {
  generate: NonNullable<FeatureHost['generate']>
  observe(units:Units,limits:Limits & {kind:FailureKind,phase:'reproduce'|'candidate'|'confirm'}):Awaitable<FailureReport>
  check?: Host['check']
  accept: Host['accept']
}
export interface RecoverOptions extends FeatureOptions {
  draft:Units
  checkIds?:readonly string[]
}
export type RecoverResult=FeatureStop | (FeatureStats & {
  status: Result['status']|'inconclusive'
  reason: string
  proposal: Result['proposal']
  observations:number
  regressionRuns:number
  trace?: Trace[]
})
export declare function recoverFailure(input:RecoverInput,host:RecoverHost,options:RecoverOptions):Promise<RecoverResult>
