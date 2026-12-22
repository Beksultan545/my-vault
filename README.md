# Liquidity Vault

Solana devnet-тегі оқу жобасы. Vault пайдаланушылардан токен қабылдап, орнына share-токен береді. Әкімші жиналған токендерді Raydium CLMM пулында жұмыс істетеді.

> Тек devnet. Нақты ақша қолданылмайды, код аудиттен өтпеген.

## Адрестер (devnet)

| Не | Explorer |
|---|---|
| Бағдарлама | [Aa8Ke2b7…](https://explorer.solana.com/address/Aa8Ke2b7kmjTurhDeVpKDcu9svWQyLx4bsSqmxeAPhhV?cluster=devnet) |
| VaultState | [HkiroSkc…](https://explorer.solana.com/address/HkiroSkczVPcABX3UsHBEWsG2g2q9aYswXHRTyybCZJ2?cluster=devnet) |
| Share mint | [rK23HN9a…](https://explorer.solana.com/address/rK23HN9amLrUoVkH9xGMaAU59Ve3coabXXzfNHtocCr?cluster=devnet) |
| TOKEN_A қоймасы | [DJFRFnCs…](https://explorer.solana.com/address/DJFRFnCsTstnoD48zWeSkpJZxZiFNDH2wteyfvUs9cKn?cluster=devnet) |
| TOKEN_B қоймасы | [6a973TK1…](https://explorer.solana.com/address/6a973TK1cLGkUoHi5aZ7Juo1hznxGRVdsp7pqeRr9SXR?cluster=devnet) |
| UserCard | [282XrSoa…](https://explorer.solana.com/address/282XrSoa1ZZHJwnHMKvxMgzUBxAfTLnvfruoBjHVUFZg?cluster=devnet) |
| TOKEN_A | [6iq4Laqs…](https://explorer.solana.com/address/6iq4LaqsjPJRz27gN9m5PrqAvjdM5GZwa1teGAJswMXd?cluster=devnet) |
| TOKEN_B | [EC88Jr9H…](https://explorer.solana.com/address/EC88Jr9HsSH8PXkoDdBwsAfM8ZCZPnUUdGSDjCz5jXw9?cluster=devnet) |
| CLMM пул | [9Q1D2moR…](https://explorer.solana.com/address/9Q1D2moR4uVhEGsddGt143w1bA3bMe9JbnN68tKdw4sH?cluster=devnet) |
| Менің позициям | [BhVZzJfx…](https://explorer.solana.com/address/BhVZzJfxj74R5JwjroRS78vRACNvrUyRipi6YqJjtfB8?cluster=devnet) |

## Аккаунттар схемасы (8-апта)

```mermaid
flowchart TD
    U["Пайдаланушы"] --> C["UserCard PDA"]
    C --> V["VaultState PDA"]
    V -->|"authority"| A["TOKEN_A қоймасы"]
    V -->|"authority"| B["TOKEN_B қоймасы"]
    V -->|"mint authority"| S["Share mint"]
    V -->|"иесі"| N["Raydium позиция NFT"]
```

| Аккаунт | Seeds | Не сақтайды |
|---|---|---|
| VaultState | `vault`, token_mint | Әкімші, токендер, пул, жалпы сома |
| Share mint | `shares`, vault_state | Share-токен |
| TOKEN_A қоймасы | `tokens`, vault_state | Салынған токендер |
| TOKEN_B қоймасы | `tokens_b`, vault_state | Пулдың екінші токені |
| UserCard | `card`, vault_state, user | Пайдаланушы қанша салғаны |

VaultState пен UserCard иесі – біздің бағдарлама. Токен аккаунттары мен share mint иесі – Token Program, ал оларды басқару құқығы VaultState PDA-да.

## Депозит (9-апта)

Бірінші салушы: `share = сома`. Кейінгілер: `share = сома × барлық share ÷ барлық токен`.

[1000 TOKEN_A депозиті](https://explorer.solana.com/tx/3xzALMRwZGGhisyJiU4tFYMMv5tv8H3HJXAc5F4erBP9g6PaswJt1qGcxpYygKsrHywUg2Zqw7pVJnKWe9qL7Mt7?cluster=devnet)

## Шығару және CPI (10-апта)

`токен = share × барлық токен ÷ барлық share`

[100 share қайтару](https://explorer.solana.com/tx/3DFkjTJ6Nx3cpYppoxN3Y9bGLPWdMT1utQkpzitk1se4AJfiuPkcKXBa8YL8GgqiJBnnnoYu4j4BRhKXc9ycPB3G?cluster=devnet) транзакциясында Token Program-ға екі CPI бар:

1. **Burn** – share-токендер жойылады, пайдаланушы қол қояды.
2. **Transfer** – токендер қоймадан қайтады, VaultState PDA атынан бағдарлама қол қояды.

## CLMM пул (11-апта)

- Бастапқы баға: 1 TOKEN_A = 1 TOKEN_B
- Диапазон: 0.897632 – 1.100754 (шамамен ±10%)
- [Пул ашу](https://explorer.solana.com/tx/2qqSUeZxGdrzpvUVQngCNomcBH95XPQck8WktAYvm3T7wNcgkzUnjppEsECavqv9VG1u4x2qkEWyJzKgoiWizqQx?cluster=devnet) · [Позиция ашу](https://explorer.solana.com/tx/3XjktkihSd6Cp7pHu4AcpzDb1V8DZ87s1KBvvJjaYwuHN8k81ozqHXc4pxLcbGjup7R5rfFpvGHrjTRwNkUoAQG5?cluster=devnet)

**Неге осы диапазон:** Екі сынақ токенінің бастапқы бағасы 1:1 болғандықтан, диапазонды сол бағаның екі жағынан шамамен 10%-дан алдым. Тар диапазон комиссияны көбірек әкеледі, бірақ баға одан тез шығып кетеді. Кең диапазон тыныш, бірақ табысы аз. ±10% – осы екеуінің ортасы. Шекаралар дәл 0.90 және 1.10 емес, себебі олар пулдың тик қадамына (60) сәйкестендірілді.

## Swap (12-апта)

| Көрсеткіш | Мәні |
|---|---|
| Берілді | 450 TOKEN_A |
| Күтілген | 447.932726 TOKEN_B |
| Минимум (−1%) | 443.453398 TOKEN_B |
| Баға | 1 → 0.995806 |

- [Сәтті swap](https://explorer.solana.com/tx/51ru1LwAU26UYoQgUq9EQ5VHzzRt84Y7G3gDZQHiqG9Lhe4JkF7ZsshHdKb3DM2nD3EQ1yN7FV8GxKK69Zyvux9E?cluster=devnet)
- [Slippage-тен қабылданбаған swap](https://explorer.solana.com/tx/3e2zuhnwWXV7wgA1e5BycpW4TBxYqtVk535kXa5qSVcGkCJ4C7Hpev2yPmjhcm3a19qkbwFhUMM3Nu9JWhKARYtA?cluster=devnet) (қате 6018, минимум әдейі екі есе жоғары қойылды)

## Позиция және ребаланс (13-апта)

| Қадам | Нәтиже |
|---|---|
| [Ашу](https://explorer.solana.com/tx/5FybF3CYyCsfwr41UteDLdVQicvxUhoJzM2BzMFJaJpmQgoKG5Qkvav7fU2CbTqkeex3ifdqjr9e57xM1E2T2wN2?cluster=devnet) | Диапазон 0.947435 – 1.042892, салынды 409.373522 A және 438.974072 B |
| [Басқа әмиянның swap-тары](https://explorer.solana.com/tx/519bSBSSEu2e3Dqzrqm9X2dFRsDXWZ5bEZyTU72so1MaiL6JXmQ37kkRddjsdavQej5Q2kHMM33vJ8F8NkUa6J3y?cluster=devnet) | Екі жаққа 1000 токеннен |
| [Комиссия жинау](https://explorer.solana.com/tx/4Hbj4j9Jjhj5SYaZNab5Cy3E6zyJ5jVKFsiXv9QcRjNc7xTcVsdTqGt1VMcAy9FuS3iYR8z7qepcPMmD3vQoZFsw?cluster=devnet) | 0.162438 A және 0.162438 B |
| [Баға диапазоннан шықты](https://explorer.solana.com/tx/4kGVgVStDPDYP4RbgQxLkqp27bqmnMV62EZRHGFw88BG9dA8oiPaoa234DKJ5ASD5Cz16qof2KL14bJ1t5yTMdMr?cluster=devnet) | 0.995879 → 0.946278 |
| [Ескі позицияны жабу](https://explorer.solana.com/tx/4hkmG67RA4R2chGysPCyV1WvGHbwg7eX9DiVpgeQSkaHrAzbSCF4b8Wgr8BpRqeRPpYiVr7fE1BzTziaGU1i4o27?cluster=devnet) | Қайтты 862.262262 A және 0 B |
| [Токендерді теңестіру](https://explorer.solana.com/tx/3yQg9tnLLY49hwC1aXs3Zeq2oofJo373edqKhNp76vH3f8FwWW26ggbkbBvzkSMWkszd15VREFPjRnWavHYMMXj7?cluster=devnet) | 451.525589 A айырбасталды |
| [Жаңа позиция](https://explorer.solana.com/tx/4naCXQFRpQkpZ8eKwWEtyHHZW1guixQ9CCScZNzXKQPkWizsRmU7EBsQsEdTDutLKvaEoh7vqJSFgob79CqSVAvC?cluster=devnet) | Диапазон 0.897632 – 0.988072 |
| [Жаңа позицияны жабу](https://explorer.solana.com/tx/T5F7QPgCwJeh6Xf3P66SNz6HyY7NWvcGK4FPPEuQcWBDEEtnEfVnSnYw1ZoQiTKKFEHp4NTLrrbJyLWqrSPGAhU?cluster=devnet) | Қайтты 439.378117 A және 425.759475 B |

Позиция ашық кезде немесе TOKEN_B қалғанда депозит пен шығару жабық.

**Ребаланс не үшін керек:** Баға диапазоннан шыққанда позиция комиссия жинауды тоқтатады және бір ғана токенге айналады. Біздің сынақта баға төменгі шектен түсіп, позиция түгел TOKEN_A болып қайтты. Сондықтан әкімші ескі позицияны жауып, токендерді қайта теңестіріп, жаңа баға маңынан жаңа позиция ашты.

## Іске қосу

```bash
yarn install
anchor test
node scripts/create-pool.cjs
node scripts/demo.cjs
```

Devnet-ке жүктеу үшін SBPF v3 үлгісі керек, командалары `NOTES.md` ішінде.

## Орындаған

**Көпжасар Бексұлтан** – жобаны құрастыру, жергілікті тесттер, devnet-ке жүктеу және толық сценарийді іске қосу.


## Веб-интерфейс (14-апта)

Phantom немесе Solflare әмиянымен жұмыс істейді. «Пайдаланушы» бетінде баланс, салу, алу, «Әкімші» бетінде айырбас, позиция ашу, комиссия жинау, жабу бар.

    cd app
    yarn install
    yarn dev --host

Сайт: http://localhost:5173 (әмиянда Solana Devnet таңдалуы керек). Сынақ токенін жіберу: `node scripts/faucet.cjs АДРЕС`.

Сайт арқылы жасалған транзакциялар:

- [Салу](https://explorer.solana.com/tx/57wGBZAUxpWWUxLvST1q3vUJGVtCL1reAyKSfR9uioFV8fG9LqfbJhen7fAfNNbXArwGEgsiy8rAEVc6FnY3fMea?cluster=devnet)
- [Алу](https://explorer.solana.com/tx/46KoRaWDSN3wfTsbaiSeUzyBxJaER1LH8mRo3WK4c74uYw8rX1J6YixRBYHG3iuCkHuAx1venAMuwFQNXeLi7Bqd?cluster=devnet)
- [Айырбас](https://explorer.solana.com/tx/55Af2E8qF2Nko936MhNCe8PsFr3b7oLVcTPVNADHZ4aHSXBRHfha8HAJpZ22wcuNay9g2dxnQts1yfMqxYX58DcM?cluster=devnet)
- [Позиция ашу](https://explorer.solana.com/tx/2XeaUWMbFYeGDwe2yqKenDuPrr3VRSj88rCbyp1ymiSPa2CjEVsiw1WSBWHwkgquZTx9LQ5doSHCiGvJ27nMgPsX?cluster=devnet)
- [Комиссия жинау](https://explorer.solana.com/tx/MD1NKF7mGThmxM8nLPP8NJxR4bszinYpzgH1z5eg7L9EXWxKcUVA2KACWSxYau87UomAonGcQbqnVWDFSUjPPyL?cluster=devnet)
- [Позицияны жабу](https://explorer.solana.com/tx/53CuQKpitaTcFyoJcU8dTHKQx51diJCRaYT6CXgQhWSnHWG4BkQapzkMKyrYdiH9hqZKWk42Kjf8gVisiCQa72rp?cluster=devnet)
- [Кері айырбас](https://explorer.solana.com/tx/FC5wyj3dmEyNrM8kHQumaVCYWrH3gG1m5eRUGoPkzJXofQYZkpWBfwSFFRDtU5hyqxCSWmk5dBTfdotznqWPcr3?cluster=devnet)
