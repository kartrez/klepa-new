// Dictionaries keep the upstream Kilo name so merges from `main` stay conflict-free.
// Every bundle that includes a dictionary gets the Klepa name here, at build time.
const fs = require("fs")

const FILES = /[\\/](?:kilo-)?i18n[\\/](?:[\w-]+[\\/])*[\w-]+\.ts$/
// `.kilo/`, `kilo.json` and camelCase keys such as `aboutKiloCode` are identifiers, not the product name.
const NAME = /(?<![\w$.@/])Kilo(?: Code)?(?![\w$/])(-?)/g

function brandText(text) {
  return text.replace(NAME, (_match, dash) => (dash ? "Klepa-" : "Klepa AI"))
}

const klepaBrandPlugin = {
  name: "klepa-brand",
  setup(build) {
    build.onLoad({ filter: FILES }, (args) => ({
      contents: brandText(fs.readFileSync(args.path, "utf8")),
      loader: "ts",
    }))
  },
}

module.exports = { brandText, klepaBrandPlugin }
