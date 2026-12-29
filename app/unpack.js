// node unpack.js file.tar.bz2 file.tar
const fs = require('fs'), [, , from, to] = process.argv;
fs.createReadStream(from).pipe(require('unbzip2-stream')()).on('error', () => process.exit(1)).pipe(fs.createWriteStream(to)).on('error', () => process.exit(1));
