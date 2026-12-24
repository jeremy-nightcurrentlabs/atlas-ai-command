# Technical papers

- [Running Mixture-of-Experts Models Larger than Graphics Memory on a Home PC](model-splitting/model-splitting.pdf) (PDF, [LaTeX source](model-splitting/model-splitting.tex))
- [Atlas Proof: Sealed, Mostly Secret Exams for Work Made by Local Language Models](atlas-proof/atlas-proof.pdf) (PDF, [LaTeX source](atlas-proof/atlas-proof.tex))

## Building them

`./build.sh model-splitting` (or `atlas-proof`) draws the charts and makes the PDF. It needs `mmdc` (the Mermaid command line tool), `latexmk`,
pdfLaTeX and Biber. All papers share the look in `atlas-paper.cls`.

Each chart has three files in `figures/`: the Mermaid source (`.mmd`), the drawing (`.svg`) and the same drawing as a PDF, because
LaTeX cannot read SVG.
