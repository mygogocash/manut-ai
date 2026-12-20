// The one revision this folder inspects. Every path the README, the matrix and the references cite is read at this
// commit, and every revision link points at it, so a reader opens the same files the author did. It is pinned and not
// taken from HEAD because the branch adds files and a later merge of alpha would move HEAD without moving what was read.
// To move it, re-read the matrix at the new commit, then change this line and the links the checker names.
export const BASE = "7b3b0ee71f3c14c26f3da0b813add099923a7df3";
export const REPOSITORY = "https://github.com/mygogocash/manut-ai";
