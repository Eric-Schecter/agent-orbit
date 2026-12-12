'use strict'
// Classic worker. Keep archived sessions local even without native Zstandard.
async function* zstdStream(file){
 let native
 try{native=new DecompressionStream('zstd')}catch{}
 if(native){
  yield* file.stream().pipeThrough(native)
  return
 }

 // fzstd 0.1.1, MIT (vendor/fzstd-LICENSE.txt), unmodified npm UMD build.
 if(!self.fzstd)importScripts('./vendor/fzstd-0.1.1.js')
 const blocks=[]
 const stream=new self.fzstd.Decompress(block=>{if(block.length)blocks.push(block)})
 for await(const bytes of file.stream()){
  // Drain between pushes so the reader can process large frames incrementally.
  for(let i=0;i<bytes.length;i+=32768){
   stream.push(bytes.subarray(i,i+32768))
   yield* blocks
   blocks.length=0
  }
 }
 stream.push(new Uint8Array(),true)
 yield* blocks
}
