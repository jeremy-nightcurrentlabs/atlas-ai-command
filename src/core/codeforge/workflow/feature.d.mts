import type {Awaitable,Host,Limits,Message} from '../embedded/v2/index.mjs'
export declare const FEATURE_DEFAULTS: Readonly<{deriveChecks:false,recoverFailure:false,competeSolutions:false}>
export type FeatureName=keyof typeof FEATURE_DEFAULTS
export type Effort='low'|'medium'|'high'
export interface RiskReport {
  score:number
  route:Effort
  thresholds:{medium:number,high:number}
  facts:Record<string,number>
  reasons:Record<string,number>
}
export interface TokenUsage {tokens?:number,inputTokens?:number,outputTokens?:number}
export type Generation=string|(TokenUsage & {text:string,usage?:TokenUsage} & (
  {reasoningTokens:number,truncated?:boolean}|{truncated:true,reasoningTokens?:number}
))
export interface Diagnostics {
  stages:Record<string,TokenUsage & {calls:number,reasoningTokens?:number,truncated?:number}>
  features:Partial<Record<'requirements'|'rules'|'alternatives'|'effort',{ran:boolean,reason:string,probes?:number,searchProbes?:number,dropped?:number}>>
  risk?:RiskReport
  routes?:(RiskReport & {afterCalls:number})[]
  outcome:string
}
export interface FeatureOptions {
  enabled?:boolean
  deadlineMs:number
  contextTokens?:number
  maxTokens?:number
  attempts?:number
  signal?:AbortSignal
  reasoningCap?:number
}
export interface FeatureHost {
  generate?(messages:Message[],index:number,limits:Limits & {feature:FeatureName,stage:string,reasoningCap:number,
    effort?:Effort,maxThinkingTokens?:number,deadlineMs:number}):
    Awaitable<Generation>
  countTokens?:Host['countTokens']
  onProgress?(event:Readonly<Record<string,unknown>>):Awaitable<void>
}
export interface FeatureStats {
  diagnostics:Diagnostics
  feature:FeatureName
  calls:number
  elapsedMs:number
  reasoningCharged:number
}
export interface FeatureStop extends FeatureStats {
  status:'disabled'|'timeout'|'cancelled'|'budget-exhausted'|'context-exhausted'|'stale-input'
  reason:string
  proposal:null
}
