import test from "node:test";
import assert from "node:assert/strict";
import { TalkClient, TalkException, OpType, ContentType, bool, i32, i64, str, struct, list, CompactType as C, decodeMessage, encodeMessage } from "../dist/index.js";

const f=(id,value)=>({id,value});
const reply=(req,fields)=>encodeMessage(req.method,"reply",req.seqId,[f(0,struct(fields))]);
const fieldsOf=(req)=>req.fields;

test("getProfile decodes schema fields",async()=>{
 const transport=async(_p,body)=>{const req=decodeMessage(body);return reply(req,[f(1,str("u123")),f(20,str("Aki")),f(31,bool(true)),f(42,i64(1234n))]);};
 const p=await new TalkClient(transport).getProfile();assert.equal(p.mid,"u123");assert.equal(p.displayName,"Aki");assert.equal(p.allowSearchByUserid,true);assert.equal(p.createdTimeMillis,1234n);
});

test("sendMessage request has destination, text, content type and reqSeq",async()=>{
 let seen;const transport=async(_p,body)=>{const req=decodeMessage(body);seen=req;return reply(req,[f(4,str("msg1")),f(2,str("u2")),f(10,str("hello")),f(15,i32(ContentType.NONE)),f(5,i64(42n))]);};
 const sent=await new TalkClient(transport,{reqSeq:8}).sendMessage("u2","hello");const args=fieldsOf(seen);assert.equal(args.find(x=>x.id===1).value.value,9);const m=args.find(x=>x.id===2).value.fields;assert.equal(new TextDecoder().decode(m.find(x=>x.id===2).value.value),"u2");assert.equal(m.find(x=>x.id===3).value.value,0);assert.equal(new TextDecoder().decode(m.find(x=>x.id===10).value.value),"hello");assert.equal(m.find(x=>x.id===15).value.value,ContentType.NONE);assert.equal(sent.id,"msg1");assert.equal(sent.createdTime,42n);
});

test("sync sends revision and returns operations plus next revision",async()=>{
 let seen;
 const transport=async(_p,body)=>{
  const req=decodeMessage(body);seen=req;
  const message=struct([f(10,str("hello"))]);
  const op=struct([f(1,i64(12n)),f(3,i32(OpType.RECEIVE_MESSAGE)),f(20,message)]);
  const opResponse=struct([f(1,list(C.STRUCT,[op])),f(2,bool(false)),f(3,struct([f(2,i64(13n))]))]);
  return reply(req,[f(1,struct([f(1,opResponse)]))]);
 };
 const client=new TalkClient(transport,{host:"https://mock",longPollPath:"/P5"});const result=await client.sync(10n,20);assert.equal(seen.method,"sync");assert.equal(seen.fields[0].value.fields.find(x=>x.id===1).value.value,10n);assert.equal(result.operations[0].type,OpType.RECEIVE_MESSAGE);assert.equal(result.operations[0].message.text,"hello");assert.equal(result.revision,13n);assert.equal(result.hasMoreOps,false);
});

test("getChats decodes chat list",async()=>{
 const transport=async(_p,body)=>{const req=decodeMessage(body);return reply(req,[f(1,list(C.STRUCT,[struct([f(1,i32(0)),f(2,str("c1")),f(6,str("Team"))])]))]);};
 const [chat]=await new TalkClient(transport).getChats(["c1"]);assert.equal(chat.chatMid,"c1");assert.equal(chat.chatName,"Team");
});

test("TalkException maps response fields",async()=>{
 const transport=async(_p,body)=>{const req=decodeMessage(body);return encodeMessage(req.method,"reply",req.seqId,[f(1,struct([f(1,i32(7)),f(2,str("nope"))]))]);};
 await assert.rejects(new TalkClient(transport).getProfile(),e=>e instanceof TalkException&&e.code===7&&e.reason==="nope");
});

test("poll yields operations and abort stops callback polling",async()=>{
 let n=0;let abortController;const transport=async(_p,body)=>{const req=decodeMessage(body);n++;const response=struct([f(1,list(C.STRUCT,[struct([f(1,i64(BigInt(n))),f(3,i32(OpType.RECEIVE_MESSAGE))])])),f(2,bool(false))]);return reply(req,[f(1,struct([f(1,response)]))]);};
 const client=new TalkClient(transport,{sleep:async()=>{abortController.abort();}});abortController=new AbortController();const seen=[];await client.startPolling(op=>{seen.push(op.revision);if(seen.length===1)abortController.abort();},0n,abortController.signal);assert.deepEqual(seen,[1n]);
});
