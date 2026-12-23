// Match known broken word fragments, leaving English identifiers and examples intact.
const replacementArtifact = /Priority[度亮于]|[行宽]Priority(?![A-Za-z])|[表箭开]Alpha(?![A-Za-z])|Alpha部|Device吸|[和供等索]Catalog(?![A-Za-z])|[用多于行择]Team(?![A-Za-z])/

export function checkDocumentationText(path, source) {
  for (const [index, line] of source.split('\n').entries()) {
    const match = replacementArtifact.exec(line)
    if (match) throw new Error(`Unexpected replacement in ${path}:${index + 1}: ${match[0]}`)
  }
}
