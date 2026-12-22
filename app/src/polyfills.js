// Solana кітапханаларына браузерде Buffer керек
import { Buffer } from "buffer";
globalThis.Buffer = globalThis.Buffer || Buffer;
