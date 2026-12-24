#!/bin/sh
# Draws the Mermaid charts and builds one paper: ./build.sh model-splitting
# Needs mmdc (Mermaid CLI), latexmk, pdfLaTeX and Biber.
set -e
here=$(cd "$(dirname "$0")" && pwd); cd "$here/$1"
draw() { "${MMDC:-mmdc}" -q -c "$here/tools/mermaid.json" ${PUPPETEER_CONFIG:+-p "$PUPPETEER_CONFIG"} -b transparent "$@"; }
for m in figures/*.mmd; do
  s="${m%.mmd}"
  # The SVG is the drawing to look at or reuse. LaTeX cannot read SVG, so the same chart is also written as a vector PDF.
  if [ ! -f "$s.svg" ] || [ "$m" -nt "$s.svg" ]; then draw -i "$m" -o "$s.svg"; fi
  if [ ! -f "$s.pdf" ] || [ "$m" -nt "$s.pdf" ]; then draw -i "$m" -o "$s.pdf"; fi
done
TEXINPUTS="$here:" latexmk -pdf -interaction=nonstopmode -halt-on-error "$1.tex"
