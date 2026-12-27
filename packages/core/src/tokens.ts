import { countTokens as count } from 'gpt-tokenizer/encoding/cl100k_base';

/** Tokens as counted by OpenAI's cl100k_base encoding, which text-embedding-3-small uses. */
export function countTokens(text: string): number {
  return text ? count(text) : 0;
}
