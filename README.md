# RSA & LCS — Parallel Machine Simulators

Two interactive 3D simulators that show, step by step, how two classic algorithms run on one processor core, on an MPI cluster and on a CUDA GPU:

- **LCS Machine Lab**: the *Longest Common Subsequence* of two sequences, with dynamic programming.
- **RSA Parallel Machine Lab**: RSA key generation, encryption and decryption, and the factoring attack.

They were made during the labs of our **Parallel Programming** course. Their purpose is to help people understand the concepts: what the algorithm computes, why it can (or cannot) run in parallel, and what each machine is doing at every moment.

**Open them in your browser:** use the website link of this repository (in the *About* box), or open `index.html` after downloading it.

Both simulators are available in **English and French**: switch with the `EN | FR` control in the top bar (or add `?lang=fr` / `?lang=en` to the address).

![LCS Machine Lab: the traceback of the subject example, drawn with arrows](docs/images/lcs.jpg)

---

## Contents

- [What you can explore](#what-you-can-explore)
- [How to use them](#how-to-use-them)
- [The concepts behind them](#the-concepts-behind-them)
- [Where the numbers come from](#where-the-numbers-come-from)
- [Running locally and building](#running-locally-and-building)
- [Repository layout](#repository-layout)
- [Résumé en français](#résumé-en-français)
- [License](#license)

---

## What you can explore

### LCS Machine Lab

The score matrix `L` is a board of cells on a table, next to an 8-node MPI cluster and a GPU server.

- **Your own sequences**: type `X` and `Y`, choose a machine, and the matrix fills in front of you.
- **One core**: the matrix is filled row by row. For the cell being computed, arrows show the neighbours its value comes from, and the bottom bar states the rule (*same letters → diagonal + 1; different → the larger of the cell above and the cell on the left*).
- **MPI cluster**: each rank owns a strip of columns; after every block of `B` rows it sends its last column (the *halo*) to the next rank. You see the pipeline fill, the messages cross the switch, and who computes or waits.
- **CUDA GPU**: kernel 1 and 2 compute one anti-diagonal per launch; kernel 3 works on tiles in shared memory.
- **The traceback**: at the end, the path from `L[m][n]` back to the border is drawn with arrows, the kept letters are marked on the matrix, and a card explains how the answer is read.
- **Ten guided scenarios**: the subject example, the pipeline fill, latency on tiny inputs, the rendezvous stall without progress, a block size that is too large, the three CUDA kernels, and the traceback on the host.

### RSA Parallel Machine Lab

A desk with four Mac minis on a 10 GbE switch and a GPU node with a Tesla T4.

- **Your own key and message**: choose `p`, `q`, `r` and a short message; the simulator builds the key (`m`, `φ(m)`, `s` with the extended Euclid algorithm), encrypts and decrypts, and shows the whole chain:
  `message → codes → blocks → C = Bʳ mod m → ciphertext → B = Cˢ mod m → message`.
- **Key generation**: the search for two large primes (sieve, then Miller–Rabin), with a master that hands out rows of candidates to the MPI workers.
- **Encrypting many blocks**: `MPI_Scatterv` / `MPI_Gatherv` on one machine or on four, and one GPU thread per block.
- **The attack**: factoring `m` by trial division, with MPI ranks or GPU threads, and why the work grows with every bit of the key.
- **Hardware you can break**: switch a node off or pull a cable during a run and the MPI job aborts, as a real one would.
- **Course examples**: Alice & Bob (`JEVOUSAIME`) and Exercise 1 (`HELLO`), plus a step-by-step view of one modular exponentiation and a complexity tab.

![RSA Parallel Machine Lab: the answer card of Exercise 1](docs/images/rsa.jpg)

---

## How to use them

Each simulator has two ways in, on the left panel:

| Mode | What it does |
|---|---|
| **Guided scenarios** | A list of ready-made runs, each showing one idea. Click one: it loads and runs. An auto tour plays them all. |
| **My own setup** | Numbered steps: *1 · what to compute*, *2 · which machine*, *3 · its settings*, *4 · run*. Every change starts a new run. |

While a run plays, the bar at the bottom explains what is happening in plain words. When it ends, the same bar becomes a card with the result and how it was obtained.

| Key | Action |
|---|---|
| `Space` | run / pause |
| `S` | next step (LCS) |
| `R` | reset |
| `1`–`9` | camera views |
| `H` | hide the panels |
| `?` | help and *Learn the basics* |
| `EN` · `FR` | language (top bar) |
| Drag · wheel | orbit · zoom |

Each simulator is a single HTML file with everything inside (3D engine, fonts, data). After downloading it, it also works offline: just open `lcs/index.html` or `rsa/index.html`.

---

## The concepts behind them

**Longest Common Subsequence.** `L[i][j]` is the length of the LCS of the first `i` letters of `X` and the first `j` letters of `Y`. Equal letters give `L[i−1][j−1] + 1`, different letters give `max(L[i−1][j], L[i][j−1])`. Phase 2 walks back from `L[m][n]`: diagonally on equal letters (the letter is kept), otherwise toward the larger neighbour. Since a cell only depends on its left, upper and upper-left neighbours, all the cells of one anti-diagonal are independent: that is what the MPI pipeline and the GPU kernels exploit.

**RSA.** Two primes `p` and `q` give `m = p·q` and `φ(m) = (p−1)(q−1)`. The public exponent `r` must be coprime with `φ(m)`; the private exponent `s` is its inverse modulo `φ(m)`. Encryption is `C = Bʳ mod m`, decryption `B = Cˢ mod m`, both computed by square-and-multiply. Breaking the key means finding `p` from `m`.

**Where the parallelism is.**

| Part | Parallel work | What the simulators show |
|---|---|---|
| LCS, phase 1 | cells of one anti-diagonal | MPI column strips with halos; one GPU launch per diagonal or per diagonal of tiles |
| LCS, phase 2 | none (one path) | the walk crossing from rank to rank, or one GPU thread |
| RSA, prime search | a few hundred candidates | a master/worker scheme with MPI; too little work for a GPU |
| RSA, many blocks | every block is independent | `Scatterv` / `Gatherv`; one GPU thread per block |
| RSA, attack | every divisor is independent | chunks of divisors per rank with `Allreduce(MIN)`; one divisor per GPU thread |

---

## Where the numbers come from

- The results shown (the LCS and its length, the primes, the keys, the ciphertexts, the factors) are computed in your browser with the same methods as the C programs of the course projects: the same random generators, the same rules, the same hashes.
- The timings come from a model of those MPI and CUDA programs, calibrated on runs measured on an Apple M4 Pro (8 performance + 4 efficiency cores, Open MPI) and on a Tesla T4 GPU (Google Colab). When a configuration matches a measured run, the simulator says so; otherwise it is labelled as an estimate.
- The 3D scenes are illustrations: they slow time down so that each step can be followed.

---

## Running locally and building

The ready-to-use pages are already in the repository (`lcs/index.html`, `rsa/index.html`). To serve the folder locally:

```sh
python3 -m http.server 8080        # then open http://localhost:8080
```

To rebuild the pages from the sources (Node.js 18 or later):

```sh
npm install
npm run build          # both;  npm run build:lcs  /  npm run build:rsa
```

The build bundles the sources with [esbuild](https://esbuild.github.io/) and inlines [three.js](https://threejs.org/), the fonts and the measured data, so each page stays a single offline file.

---

## Repository layout

```
├── index.html            landing page (choose a simulator and a language)
├── lcs/index.html        LCS Machine Lab, built
├── rsa/index.html        RSA Parallel Machine Lab, built
├── src/lcs/              LCS sources: scene, matrix, MPI/CUDA schedule, console, EN/FR texts
├── src/rsa/              RSA sources: scene, RSA arithmetic, schedule, console, EN/FR texts
├── scripts/build.mjs     builds both pages
└── docs/images/          screenshots
```

---

## Résumé en français

Deux simulateurs 3D interactifs, réalisés dans le cadre des travaux pratiques de notre cours de **programmation parallèle**, pour aider à comprendre :

- **la plus longue sous-séquence commune (LCS)** : le remplissage de la matrice des scores, la remontée (*traceback*), puis l'exécution en pipeline sur un cluster MPI et sur un GPU CUDA ;
- **RSA** : la génération des clés (crible, Miller–Rabin, Euclide étendu), le chiffrement et le déchiffrement par exponentiation modulaire, et l'attaque par divisions successives, en séquentiel, avec MPI et sur GPU.

On peut suivre des scénarios guidés ou saisir ses propres séquences, sa propre clé et son propre message. Une barre en bas de l'écran explique chaque étape, et une carte résume à la fin comment le résultat a été obtenu. Les deux simulateurs sont disponibles en français et en anglais (bouton `EN | FR` en haut, ou `?lang=fr` dans l'adresse).

**Les ouvrir :** lien du site dans l'encadré *About* du dépôt, ou `index.html` après téléchargement.

![Le simulateur LCS en français : la remontée de vos propres séquences](docs/images/lcs-fr.jpg)

---

## License

The code is released under the [MIT License](LICENSE). It bundles [three.js](https://threejs.org/) (MIT) and the [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) fonts (SIL Open Font License 1.1).

by DAG
