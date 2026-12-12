// Generates a 12-word BIP-39 Recovery key (128 bits of entropy) on the Device.
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

/** Returns twelve lowercase BIP-39 words for a new Recovery key. */
export function newRecoveryWords(): string[] {
  return generateMnemonic(wordlist, 128).split(" ");
}
