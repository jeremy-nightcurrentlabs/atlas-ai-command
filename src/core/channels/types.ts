// Chat channels: ways to talk to Atlas from somewhere other than its own screens
// (Matrix first; others can be added by writing one file that fits this shape).
//
// A channel only carries messages. What to do with a message is decided in one place for all
// channels (conversations.ts), so every channel behaves the same and uses the same queue.

/** A message that arrived from a chat network. */
export type Incoming = {
  channel: string;        // which channel it came through, for example 'matrix'
  room: string;           // the room or conversation, as the network names it
  roomName?: string;      // its readable name, when known
  from: string;           // the sender's name on that network, exactly as the network gives it (for Matrix: "@sam:example.org")
  text: string;
  direct: boolean;        // a one-to-one conversation with Atlas
  mentioned: boolean;     // Atlas was addressed by name in a shared room
  id: string;             // the network's own id for this message (used to ignore repeats)
  at: number;             // when it was sent (milliseconds)
  encrypted?: boolean;    // it arrived end-to-end encrypted (only then can it agree to anything on the owner's behalf)
};

/** Who is called by name in a message: their names on the network, the name as it stands in the text, or everyone in the room. */
export type Mention = { ids: string[]; name?: string; room?: boolean };

/** How the conversation logic answers into the room a message came from. */
export type Reply = {
  say(text: string, mention?: Mention): Promise<void>;
  /** The names on the network of who is in this room, without Atlas. null when that is not known. */
  members?(): string[] | null;
  /** Replaces the last thing said (for a "working on it" line that becomes the answer). Channels that cannot edit send a new message. */
  update?(text: string): Promise<void>;
  typing?(on: boolean): Promise<void>;
  picture?(png: Buffer, caption: string, id?: string): Promise<void>;
  /** Sends a file. A channel that cannot do that leaves this out, and the person is told. */
  file?(f: { name: string; type: string; data: Buffer }): Promise<void>;
};

export type ChannelStatus = { id: string; kind: string; name: string; state: 'off' | 'starting' | 'on' | 'problem'; detail: string; rooms?: number; encrypted?: boolean };

export interface Channel {
  readonly id: string;
  readonly kind: string;
  start(onMessage: (msg: Incoming, reply: Reply) => void): Promise<void>;
  stop(): Promise<void>;
  status(): ChannelStatus;
}
