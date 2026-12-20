// Dizionario dei bersagli: 8 codici 4x4 (famiglia AprilTag 16h5),
// abbastanza diversi tra loro anche se il foglio è ruotato.
// File classico (non modulo) perché lo usano sia la pagina sia il worker.
var FOTONE_DICT = 'FOTONE16';
var FOTONE_COUNT = 8;
AR.DICTIONARIES[FOTONE_DICT] = {
  nBits: 16,
  tau: 2,
  codeList: [0x231b, 0x2ea5, 0x346a, 0x45b9, 0x79a6, 0x7f6b, 0xb358, 0xe745],
};
