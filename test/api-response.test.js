import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readApiJson} from '../api-response.js';
test('proxy HTML becomes an actionable HTTP error without exposing HTML or parser details',async()=>{
 for(const status of [413,502,503,504])await assert.rejects(readApiJson(new Response('<html><h1>private proxy details</h1></html>',{status})),e=>e.status===status&&e.message.includes('HTTP '+status)&&!e.message.includes('<html>')&&!e.message.includes('private proxy')&&!e.message.includes('Unexpected token'));
 assert.deepEqual(await readApiJson(Response.json({code:'SERVER_UPDATING'},{status:503})),{code:'SERVER_UPDATING'});assert.deepEqual(await readApiJson(Response.json(['a'])),['a']);await assert.rejects(readApiJson(new Response('not json',{status:200})),/HTTP 200/);
});
