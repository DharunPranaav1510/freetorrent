// Makes the start of every connection to someone hundreds of times lighter.
//
// Every connection to someone in a torrent begins with fresh keys for a
// "Diffie-Hellman" exchange, and WebTorrent sets that up from nothing each
// time. Almost all of that is checking again that the same well-known number,
// written in the BitTorrent rules, is a prime. In Electron that stops the
// engine for about 60 milliseconds for each connection, and there are hundreds.
// Here it is checked once. Every connection still gets keys of its own.

import crypto from 'node:crypto'

const PRIME = 'ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a63a36210000000000090563'
const original = crypto.createDiffieHellman
let shared = null

/** Does what WebTorrent needs of a DiffieHellman, with the shared one. Nothing
 *  waits in between, so two connections can't get each other's keys. */
class Keys {
  #mine = crypto.randomBytes(20) // 160 bits, as the BitTorrent rules say.

  generateKeys () {
    shared.setPrivateKey(this.#mine)
    return shared.generateKeys()
  }

  computeSecret (theirs) {
    shared.setPrivateKey(this.#mine)
    return shared.computeSecret(theirs)
  }
}

crypto.createDiffieHellman = function (prime, ...rest) {
  if (prime !== PRIME) return original.call(this, prime, ...rest)
  shared ??= original.call(this, prime, ...rest)
  return new Keys()
}
