// Stream complete journals, including concatenated frames, and support
// Node releases without native Zstandard.
export async function* portableZstd(stream){
 const {default:{Decompress}}=await import('../docs/vendor/fzstd-0.1.1.js')
 const blocks=[]
 const decoder=new Decompress(block=>{if(block.length)blocks.push(block)})
 for await(const bytes of stream){
  for(let i=0;i<bytes.length;i+=32768){
   decoder.push(bytes.subarray(i,i+32768))
   yield* blocks
   blocks.length=0
  }
 }
 decoder.push(new Uint8Array(),true)
 yield* blocks
}
