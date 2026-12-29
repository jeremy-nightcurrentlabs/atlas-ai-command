# CodeForge Embedded

This directory is the MIT-licensed CodeForge Embedded distribution. Keep LICENSE with copies of this software.

The controller, adapters and declarations are CodeForge project code. The revision and line alignment helpers derive from CodeForge's own addon/patch.mjs and v2/regions.mjs. No third-party implementation, Atlas source, model weights, test fixtures or runtime dependencies are bundled. The only imports outside this directory are Node built-ins. The host's own license and dependencies remain separate.

The private package flag prevents accidental registry publication. Atlas can vendor these readable files directly. This license notice applies to this directory and its packaged copy. It does not change historical releases.
