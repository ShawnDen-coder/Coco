export const PLUGIN_NAME = "acme.hello-notes";
export const PLUGIN_VERSION = "0.1.0";

export const OP_LIST_NOTES = "acme.hello-notes.list";
export const OP_ADD_NOTE = "acme.hello-notes.add";
export const OP_REMOVE_NOTE = "acme.hello-notes.remove";

export interface Note {
  id: string;
  text: string;
  createdAt: string;
}

export interface NoteCalls {
  [OP_LIST_NOTES]: { input: Record<string, never>; output: { notes: Note[] } };
  [OP_ADD_NOTE]: { input: { text: string }; output: { note: Note; notes: Note[] } };
  [OP_REMOVE_NOTE]: { input: { id: string }; output: { notes: Note[] } };
}
