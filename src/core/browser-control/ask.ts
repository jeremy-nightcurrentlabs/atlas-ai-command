// Which steps in the browser are important enough to ask the owner about each time.
//
// Looking something up is not. Whatever sends, buys, posts, deletes or agrees to something is. A page can name its buttons
// as it likes, so this is a net for honest pages, and what is unclear counts as important: a button without a name, a form
// that sends something, Enter in a field that is no search field.
import type { Thing } from './in-page.ts';

const W = (l: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${l})(?![\\p{L}\\p{N}])`, 'iu');
/** On anything that can be pressed, links too. */
const ALWAYS = W('buy(?: \\w+)? now|pay|pay(?:ment)? now|place (?:your |my )?order|order now|check ?out|purchase|delete|remove|unsubscribe|confirm|authori[sz]e|approve|transfer|withdraw|deactivate|donate|jetzt kaufen|zahlungspflichtig bestellen|bezahlen|löschen|entfernen|bestätigen|überweisen|comprar ahora|pagar|eliminar|borrar|confirmar|acheter|payer|supprimer|confirmer|acquista|paga|elimina|conferma|excluir|kopen|betalen|verwijderen|bevestigen');
/** On buttons. */
const BUTTON = W('buy|order|bid|subscribe|book|reserve|send|post|publish|tweet|share|reply|comment|cancel|close account|sign|sign ?up|register|create|agree|accept(?: all)?|i accept|allow|submit|apply|save|update|change|invite|join|follow|unfollow|like|vote|upload|install|download|enable|disable|turn (?:on|off)|connect|disconnect|block|report|request|start (?:free )?trial|continue to payment|finish|complete|log ?out|sign ?out|add (?:card|payment|address|funds)|kaufen|bestellen|buchen|senden|absenden|veröffentlichen|teilen|antworten|kündigen|stornieren|zustimmen|akzeptieren|speichern|ändern|abonnieren|registrieren|comprar|pedir|reservar|enviar|publicar|compartir|responder|cancelar|aceptar|guardar|suscribirse|commander|réserver|envoyer|publier|partager|répondre|annuler|accepter|enregistrer|s.abonner|ordina|prenota|invia|pubblica|condividi|rispondi|annulla|accetta|salva|aceitar|salvar|assinar|bestel|boek|verstuur|verzenden|plaatsen|delen|annuleren|accepteren|opslaan');
/** Letters of other alphabets: these lists do not know the words, so a button with such a name is asked about. */
const OTHER = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Devanagari}]/u;

export function important(what: string, thing: Thing | undefined, enter: boolean): boolean {
  if (!thing) return false;                                    // nothing is there, so nothing will be done
  if (what === 'type') return enter && !(thing.search && !thing.post);
  if (what !== 'click') return false;
  if (ALWAYS.test(thing.name)) return true;
  if (thing.role === 'switch') return true;
  if (['link', 'tab', 'field', 'choice', 'checkbox', 'radio', 'option'].includes(thing.role)) return false;
  return !thing.name || thing.post === true && thing.submits === true || BUTTON.test(thing.name) || OTHER.test(thing.name);
}
