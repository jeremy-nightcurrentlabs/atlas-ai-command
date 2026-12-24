% Shared look of the papers of NightCurrent Labs. Build with latexmk -pdf (pdfLaTeX and Biber).
\NeedsTeXFormat{LaTeX2e}
\ProvidesClass{atlas-paper}[2026/12/24 NightCurrent Labs technical paper]
\LoadClass[11pt,a4paper]{article}
\RequirePackage[T1]{fontenc}
\RequirePackage[utf8]{inputenc}
\RequirePackage{lmodern,microtype}
\RequirePackage[margin=26mm,headheight=15pt]{geometry}
\RequirePackage{amsmath,amssymb,graphicx,booktabs,tabularx,longtable,array,caption,enumitem,float,needspace}
\RequirePackage{xcolor,tikz,fancyhdr,lastpage,titlesec,siunitx,csquotes}
\RequirePackage{algorithm,algpseudocode,listings}
\RequirePackage[backend=biber,style=numeric-comp,sorting=none,maxbibnames=8,giveninits=true]{biblatex}
\definecolor{atlasink}{HTML}{14283C}
\definecolor{atlasaccent}{HTML}{1F6F8B}
\definecolor{atlasrule}{HTML}{B8C4CE}
\RequirePackage[colorlinks,linkcolor=atlasaccent,citecolor=atlasaccent,urlcolor=atlasaccent,pdfusetitle]{hyperref}
\RequirePackage[capitalise,noabbrev]{cleveref}
\captionsetup{font=small,labelfont={bf,color=atlasink},margin=8pt}
\captionsetup[table]{position=top}
\titleformat{\section}{\Large\bfseries\color{atlasink}}{\thesection}{0.7em}{}
\titleformat{\subsection}{\large\bfseries\color{atlasink}}{\thesubsection}{0.7em}{}
\setlist{itemsep=2pt,topsep=4pt}
\setlength{\parskip}{4pt plus 1pt}
\setlength{\emergencystretch}{2em}
\widowpenalty=10000 \clubpenalty=10000
\lstset{basicstyle=\ttfamily\small,breaklines=true,columns=fullflexible,frame=single,rulecolor=\color{atlasrule},keepspaces=true}
% Details of one paper
\newcommand{\papersubtitle}[1]{\gdef\@papersubtitle{#1}}\papersubtitle{}
\newcommand{\paperrunning}[1]{\gdef\@paperrunning{#1}}\paperrunning{}
\newcommand{\paperversion}[1]{\gdef\@paperversion{#1}}\paperversion{1.0}
\newcommand{\paperkeywords}[1]{\gdef\@paperkeywords{#1}}\paperkeywords{}
\newcommand{\paperurl}[1]{\gdef\@paperurl{#1}}\paperurl{https://github.com/jeremy-nightcurrentlabs/atlas-ai-command}
% Every page has its number, the cover too
\newcommand{\pagecount}{\small Page \thepage\ of \pageref*{LastPage}}
\pagestyle{fancy}\fancyhf{}
\fancyhead[L]{\small\color{atlasink}\@paperrunning}
\fancyhead[R]{\small\color{atlasink}NightCurrent Labs}
\fancyfoot[C]{\pagecount}
\renewcommand{\headrulewidth}{0.4pt}
\fancypagestyle{plain}{\fancyhf{}\fancyfoot[C]{\pagecount}\renewcommand{\headrulewidth}{0pt}}
\newcommand{\makecover}{%
  \begin{titlepage}\setcounter{page}{1}\thispagestyle{plain}\noindent%
  \begin{tikzpicture}[remember picture,overlay]
    \fill[atlasink] (current page.north west) rectangle ([yshift=-62mm]current page.north east);
    \fill[atlasaccent] ([yshift=-62mm]current page.north west) rectangle ([yshift=-64mm]current page.north east);
    \node[anchor=west,text=white,font=\Large\bfseries] at ([xshift=26mm,yshift=-28mm]current page.north west) {NightCurrent Labs LLC};
    \node[anchor=west,text=white,font=\large] at ([xshift=26mm,yshift=-38mm]current page.north west) {Atlas AI Command \textperiodcentered\ Technical paper};
  \end{tikzpicture}\par
  \setlength{\parindent}{0pt}\vspace*{58mm}
  {\raggedright\color{atlasink}\fontsize{26}{32}\selectfont\bfseries\@title\par}
  \vspace{7mm}{\raggedright\Large\color{atlasaccent}\@papersubtitle\par}
  \vspace{16mm}{\large\@author\par}
  \vspace{2mm}{\large\@date\par}
  \vspace{2mm}{Version \@paperversion\par}
  \vfill{\color{atlasrule}\rule{\linewidth}{0.5pt}}\par
  {\small\textbf{Keywords:} \@paperkeywords\par\smallskip\url{\@paperurl}\par}
  \vspace{8mm}
  \end{titlepage}\setcounter{page}{2}}
\newenvironment{foreword}{\clearpage\section*{Foreword}\addcontentsline{toc}{section}{Foreword}}{\par}
\newenvironment{paperabstract}{\clearpage\section*{Abstract}\addcontentsline{toc}{section}{Abstract}}{\par}
\newcommand{\makecontents}{\clearpage\tableofcontents\bigskip\listoffigures\listoftables\clearpage}
\newcommand{\makereferences}{\clearpage\printbibliography[heading=bibintoc,title={References}]}
% A Mermaid chart: figures/<name>.mmd is the source, <name>.svg the drawing, <name>.pdf what LaTeX reads
\newcommand{\chart}[4][\linewidth]{\begin{figure}[htbp]\centering\includegraphics[width=#1,height=0.72\textheight,keepaspectratio]{figures/#2.pdf}\caption{#3}\label{fig:#4}\end{figure}}
