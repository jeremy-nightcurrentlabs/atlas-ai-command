export declare const API_VERSION: 1
export declare const VERSION: '2.0.0-alpha.4'
export type Units = Readonly<Record<string,string>>
export type Awaitable<T> = T | Promise<T>
export type Omission = { scope: 'units'|'context', path: string, reason: string }
export type Example = {name:string,path:string,fn:string,args:unknown[],expected:unknown}
export interface FileInput {
  units?: Units
  files?: Units
  context?: Units
  issue: string
  checks?: Example[]
  extensions?: string[]
  languageRules?: string
  create?: string[]
  allowDelete?: boolean
  allowRename?: boolean
  onOmit?: 'skip'|'decline'
}
export interface Job {
  units: Units
  context?: Units
  prompt: string
  omitted?: Omission[]
  valid(snapshot:Units):boolean
  parse(text:string,base:Units):Units|null
  partial?(text:string,base:Units):{missing:string,units:Units}|null
  regions?(a:Units,b:Units):IterableIterator<{path:string,line:number,snapshot:Units}>
}
export type DeclinedJob = {status:'not-suitable',reason:string,omitted:Omission[]}
export type Message = {role:'user'|'assistant',content:string}
export type Check = {id:string,pass:boolean,detail?:string}
export interface Limits {
  readonly signal: AbortSignal
  readonly context: Units
  readonly contextTokens: number
  readonly maxTokens: number
}
export type Progress = {phase:'generate'|'check'|'checked'|'probe'|'accept',step:string,call:number,probe:number,failed:number|null}
export interface Host {
  generate(messages:Message[],index:number,limits:Limits):Awaitable<string>
  check(units:Units,limits:Limits):Awaitable<Check[]>
  accept(units:Units,limits:Limits):Awaitable<boolean>
  countTokens?(messages:Message[],limits:Limits):Awaitable<number>
  onProgress?(event:Progress):Awaitable<void>
}
export interface Options {
  tolerant?: boolean
  draft?: Units
  attempts?: number
  probes?: number
  contextTokens?: number
  maxTokens?: number
  deadlineMs?: number
  signal?: AbortSignal
  keepBest?: boolean
  detailChars?: number
  checkIds?: readonly string[]
  stallLimit?: number
  strategy?: 'plain'|'adaptive'
  rollback?: boolean
  diagnose?: boolean
  complete?: boolean
  recover?: boolean
  regions?: boolean
}
export interface AtlasOptions extends Options {
  enabled?: boolean
  apiVersion: number
  contextTokens: number
  maxTokens: number
  draft: Units
  attempts: number
  deadlineMs: number
}
export type Proposal = {base:string,revision:string,units:Units,route:string}
export type Trace = {step:string,call:number,probe?:number,accepted?:boolean,failed?:number,repeated?:boolean,invalid?:boolean,partial?:boolean}
export interface Result {
  status:'verified'|'rejected'|'unresolved'|'context-exhausted'|'no-public-failure'|'not-suitable'|'cancelled'|'timeout'|'stalled'
  reason:string
  calls:number
  checks:number
  probes:number
  fallbackAllowed:boolean
  omitted:Omission[]
  trace:Trace[]
  proposal:Proposal|null
  best?:{verified:false,units:Units,revision:string,failed:number}
}
export declare function revision(units:Units):string
export declare function fileJob(input:FileInput,options?:Pick<Options,'recover'|'tolerant'>):Job|DeclinedJob
export {fileJob as codingJob}
export declare function runJob(job:Job|DeclinedJob,host:Host,options?:Options):Promise<Result>
export declare function repairInAtlas(input:FileInput,host:Host,options?:AtlasOptions):Promise<Result & {owner:'atlas'|'codeforge'}>
