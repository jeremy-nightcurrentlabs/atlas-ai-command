import type {Units, Awaitable, FileInput, Limits, Message, Host, Proposal, Trace, Result} from '../embedded/v2/index.mjs'
export {repairInAtlas,runJob,revision,API_VERSION} from '../embedded/v2/index.mjs'
export declare function fileJob(input:FileInput & {approvedFiles?:string[]},options?:{recover?:boolean}):ReturnType<typeof import('../embedded/v2/index.mjs').fileJob>
export type {Units,Limits,Message,Check,Host,Proposal} from '../embedded/v2/index.mjs'
export declare const VERSION:'2.0.0-alpha.10'
export * from './feature.mjs'
export * from './derive.mjs'
export * from './request.mjs'
export * from './recover.mjs'
export * from './compete.mjs'
export type Observation={ok:true,value:unknown}|{ok:false}
export type Challenge=Host['check'] & {readonly hints:readonly string[]}
export interface ChallengeOptions {
  domains:unknown[][]
  maxCases?:number
  baseline?:Units
  oracle?:(args:unknown[])=>unknown
  relations?:{id:string,kind:'same'|'different',transform:(args:unknown[])=>unknown[]|null}[]
  evaluate(units:Units,cases:unknown[][],limits:Limits):Awaitable<Observation[]>
}
export declare function createChallenge(options:ChallengeOptions):Challenge
