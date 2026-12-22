# Liquidity Vault – қазіргі жағдай

Жаңартылған күні: 2026-12-22

> Бұл файлда тек ашық адрестер бар. Құпия кілттерді, seed-фразаны, Helius API кілтін
> және `*-keypair.json`, `buffer.json`, `id.json` файлдарының ішін мұнда жазбаңыз.

## Қысқаша

- 8–13 апталардың коды жазылды, жергілікті 9 тест өтті.
- 11-аптаның токендері мен CLMM пулы devnet-те тұр.
- Бағдарлама (vault) devnet-те тұр, SBPF v3 үлгісінде.
- `demo.cjs` толық сценарийі devnet-те өтті, сілтемелер `demo.json` ішінде.
- Келесі қадам: README, GitHub, 14-аптаның веб-интерфейсі.

## Не істелді

| Апта | Не дайын | Commit |
|---|---|---|
| 8 | `initialize_vault`, `create_user_card` | `c5e73f9` |
| 9 | `deposit`, share есептеу | `71c365c` |
| 10 | `withdraw` | `d2be67f` |
| 11 | Екі токен, CLMM пул, позиция (devnet) | `210ee29` |
| 12–13 | `connect_pool`, `swap`, `open_position`, `collect_fees`, `close_position` | `732e19d` |

Коммиттер `master` тармағында. GitHub-қа әлі жүктелген жоқ (remote жоқ).

## Не қалды

- [x] Бағдарламаны SBPF v3 үлгісінде жинау
- [x] Ескі buffer-ді жауып, SOL-ды қайтару
- [x] Devnet-ке жүктеу
- [x] `node scripts/demo.cjs`: 8–13 апталардың devnet транзакциялары
- [ ] README: аккаунттар схемасы, Explorer сілтемелері, диапазон, комиссия
- [ ] 14-апта: веб-интерфейс (Phantom, салу, алу, әкімші беті)
- [ ] GitHub-қа жүктеу
- [ ] 15-апта: Demo Day сценарийі, қосалқы видео
- [ ] 16-апта: қорғауға дайындық

## Ашық адрестер (devnet)

| Не | Адрес |
|---|---|
| Әмиян (әкімші) | `8qsMMfKDkL8RCctcKzbACruny3X48eP8qtBX2uVgopWU` |
| Program ID | `Aa8Ke2b7kmjTurhDeVpKDcu9svWQyLx4bsSqmxeAPhhV` |
| VaultState | `HkiroSkczVPcABX3UsHBEWsG2g2q9aYswXHRTyybCZJ2` |
| Share mint | `rK23HN9amLrUoVkH9xGMaAU59Ve3coabXXzfNHtocCr` |
| TOKEN_A қоймасы | `DJFRFnCsTstnoD48zWeSkpJZxZiFNDH2wteyfvUs9cKn` |
| TOKEN_B қоймасы | `6a973TK1cLGkUoHi5aZ7Juo1hznxGRVdsp7pqeRr9SXR` |
| UserCard | `282XrSoa1ZZHJwnHMKvxMgzUBxAfTLnvfruoBjHVUFZg` |
| Ескі buffer (жабылған, SOL қайтарылған) | `2v4aHXZV2APjmeHWFtdD92yJeVJjafuxRBp3QuHWrgsq` |
| TOKEN_A | `6iq4LaqsjPJRz27gN9m5PrqAvjdM5GZwa1teGAJswMXd` |
| TOKEN_B | `EC88Jr9HsSH8PXkoDdBwsAfM8ZCZPnUUdGSDjCz5jXw9` |
| CLMM пул | `9Q1D2moR4uVhEGsddGt143w1bA3bMe9JbnN68tKdw4sH` |
| Менің позициям | `BhVZzJfxj74R5JwjroRS78vRACNvrUyRipi6YqJjtfB8` |
| Raydium CLMM (devnet) | `DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH` |

Пулдың қалған адрестері `pool.json` ішінде.

Бағдарлама орнына 1.19 SOL кетті. Ескі buffer-дегі 1.31 SOL қайтарылды.

## Жүктеу алғашында неге өтпеді

1. `--use-rpc` арқылы: devnet сервері `429 Too Many Requests` берді, 0.0%-да тұрып қалды.
2. `--use-rpc` қолданбай: файл buffer-ге жүктелді, бірақ соңғы қадамда қате шықты:
   `Detected sbpf_version required by the executable which are not enabled`.

Себебі: devnet-те SIMD-0500 қосылған (epoch 1224), SBPF v0, v1, v2 үлгілері қабылданбайды.
Шешімі: Solana 4.3.0 құралымен v3 үлгісінде жинау. Ол компьютерде бар, бірақ әдепкіде 2.1.0 қосулы.

Осы код бөлек сынақ папкасында v3 үлгісінде қатесіз жиналды (463 320 байт, `Flags: 0x3`).
V3 нұсқасы жергілікті желідегі Raydium көшірмесінде `demo.cjs` толық сценарийінен және 9 тесттен өтті.
Кейін devnet-ке жүктеліп, сонда да толық өтті.

## Қолданылған командалар

```bash
# Жобаны бастау
anchor init my-vault
cargo generate-lockfile                      # алдында CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback
cargo update -p blake3 --precise 1.8.2       # алдында сол айнымалы

# Жинау және тест
anchor build
anchor test

# 11-апта
yarn add -D @raydium-io/raydium-sdk-v2@0.2.41-alpha decimal.js@10.6.0
node scripts/create-pool.cjs

# Жүктеу әрекеттері (екеуі де өтпеді)
solana-keygen new --no-bip39-passphrase -s -o target/deploy/buffer.json
solana program deploy target/deploy/my_vault.so --url devnet --program-id target/deploy/my_vault-keypair.json --buffer target/deploy/buffer.json --use-rpc --max-sign-attempts 100
solana program deploy target/deploy/my_vault.so --url devnet --program-id target/deploy/my_vault-keypair.json --buffer target/deploy/buffer.json --max-sign-attempts 100
```

## v3 жинау және жүктеу (орындалды)

`~/my-vault` ішінде, бір терезеде, ретімен:

```bash
# 1. Осы терезеде ғана Solana 4.3.0 қосу
export PATH="$HOME/.local/share/solana/install/releases/stable-44b42d45ec7e555b26ca15ad924a7432d18aaa9f/solana-release/bin:$PATH"
solana --version

# 2. v3 үлгісінде жинау және тексеру (Flags: 0x3 болуы керек)
cargo-build-sbf --arch v3 --manifest-path programs/my-vault/Cargo.toml --sbf-out-dir target/deploy
readelf -h target/deploy/my_vault.so | grep Flags

# 3. Ескі buffer-ді жабу, 1.31 SOL әмиянға қайтады
solana program close 2v4aHXZV2APjmeHWFtdD92yJeVJjafuxRBp3QuHWrgsq --url devnet

# 4. Жүктеу
solana-keygen new --no-bip39-passphrase -s -o target/deploy/buffer2.json
solana program deploy target/deploy/my_vault.so --url devnet --program-id target/deploy/my_vault-keypair.json --buffer target/deploy/buffer2.json --max-sign-attempts 100

# 5. Толық сценарий
node scripts/demo.cjs
```

Ескерту: v3 жинағаннан кейін `anchor build` немесе `anchor test` іске қосылса, файл қайтадан v0 болады.
Жүктер алдында 2-қадамды қайталаңыз.
