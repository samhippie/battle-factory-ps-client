Battle Factory
========================================================================

A single-player gen 9 Battle Factory (singles and doubles) that runs entirely
in the browser: no server, login or multiplayer. It's a pruned fork of the
Pokémon Showdown client.

- The simulator, the trainer AI and the challenge rules come from the sibling
  `../pokemon-showdown` checkout, bundled into a web worker
  (`js/factory-worker.js`) by `build-tools/build-factory`.
- The app itself is `play.pokemonshowdown.com/src/factory-app.tsx`; it reuses
  Showdown's battle engine (`battle*.ts`) to draw battles.
- Your run and records are kept in the browser's localStorage.
- Sprites, sounds and music load from play.pokemonshowdown.com, so playing
  needs an internet connection.

Building and playing
------------------------------------------------------------------------

Install Node.js (24.12 or later), then:

    node build

This builds `../pokemon-showdown`, writes the game data and the worker
bundle, compiles `src/` and writes `play.pokemonshowdown.com/index.html`.
`node build compile` skips the data and worker step.

Web workers don't run from `file://`, so serve the folder over HTTP:

    python build-tools/serve.py

and open http://localhost:8080/. (Plain `python -m http.server` can serve
`.js` as `text/plain` on Windows, which Firefox won't run as a worker.)

`npm test` builds, type-checks, lints and runs the tests.

Publishing
------------------------------------------------------------------------

The site is served by GitHub Pages from https://github.com/samhippie/battle-factory
at https://samhippie.github.io/battle-factory/. Commit your changes in both
repos and push them to https://github.com/samhippie/battle-factory-ps-client
and https://github.com/samhippie/battle-factory-ps-server (so the published
source matches the site), then:

    node build-tools/deploy --push

It builds, copies the site into a checkout of that repo in `../battle-factory`
(cloning it if needed), commits and pushes. Leave out `--push` to look at the
commit first.

License
------------------------------------------------------------------------

Pokémon Showdown's client is distributed under the terms of the [AGPLv3][6].

The reason is mostly because I don't want low-effort proprietary forks that add bad code that steals everyone's passwords, or something like that.

If you're doing _anything_ else other than forking, _especially_ if you want to some client code files in your own open-source project that you want to release under a more permissive license (like, if you want to make your own multiplayer open-source game client for a different game), please ask at `staff@pokemonshowdown.com`. I hold all the copyright to the AGPLv3 parts and can relicense them to MIT for you.

  [6]: http://www.gnu.org/licenses/agpl-3.0.html

**WARNING:** This is **NOT** the same license as Pokémon Showdown's server.
