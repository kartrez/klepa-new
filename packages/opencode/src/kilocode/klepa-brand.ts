// Upstream texts keep the Kilo name so merges stay clean; users and models see Klepa.
// Lowercase identifiers (`.kilo/`, `kilo.json`, `kilo serve`) are real paths and commands, so they stay.
const NAME = /(?<![\w$.\-/@])Kilo(?: Code)?(?![\w$\-/])/g

const TRACKER = /https:\/\/github\.com\/Kilo-Org\/kilocode(?:\/issues)?/g
const SUPPORT = "https://klepa.gpt-chat.by/support/"

// The paragraph sends the agent to Kilo's documentation, which does not describe Klepa.
const DOCS = /^(?:- )?When (?:the user directly asks|users ask directly) about Kilo\b.*\n?/gm

export function brand(text: string) {
  return text.replace(NAME, "Klepa")
}

export function brandPrompt(text: string) {
  return brand(text.replace(DOCS, "").replace(TRACKER, SUPPORT)).replace(
    /^(You are|Your name is) opencode\b/gm,
    "$1 Klepa",
  )
}
