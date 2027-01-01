// The voices Atlas can speak with. They all come in the one file of the model (talker.ts), in this order, and all of them speak English: those
// that were made from another language with its accent.
export type Speaker = { id: string; name: string; accent: string; kind: 'woman' | 'man' };
const ACCENTS: Record<string, string> = { a: 'American', b: 'British', e: 'Spanish', f: 'French', h: 'Hindi', i: 'Italian', j: 'Japanese', p: 'Portuguese', z: 'Chinese' };
const IDS = ('af_alloy af_aoede af_bella af_heart af_jessica af_kore af_nicole af_nova af_river af_sarah af_sky am_adam am_echo am_eric am_fenrir am_liam am_michael am_onyx am_puck am_santa '
  + 'bf_alice bf_emma bf_isabella bf_lily bm_daniel bm_fable bm_george bm_lewis ef_dora em_alex ff_siwis hf_alpha hf_beta hm_omega hm_psi if_sara im_nicola jf_alpha jf_gongitsune jf_nezumi jf_tebukuro jm_kumo '
  + 'pf_dora pm_alex pm_santa zf_xiaobei zf_xiaoni zf_xiaoxiao zf_xiaoyi zm_yunjian zm_yunxi zm_yunxia zm_yunyang em_santa').split(' ');
/** The one that sounds best, by the word of its maker and to the ear. */
export const FIRST = 'af_heart';
/** A voice of the computer instead, see "voice" in the settings. */
export const COMPUTER = 'pc';
export const SPEAKERS: Speaker[] = IDS.map(id => ({ id, name: id[3].toUpperCase() + id.slice(4), accent: ACCENTS[id[0]], kind: id[1] === 'f' ? 'woman' : 'man' }));
/** Its place in the file of the model. */
export const placeOf = (id: string) => IDS.indexOf(id);
export const isSpeaker = (v: unknown): v is string => typeof v === 'string' && IDS.includes(v);
