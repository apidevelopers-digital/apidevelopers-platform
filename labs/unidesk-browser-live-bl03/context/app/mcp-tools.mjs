// Prototype only: no network, credentials, or real provider actions.
const obj = properties => ({type:'object', properties, additionalProperties:false,
  required:Object.keys(properties)});
const id = {type:'string', minLength:1, maxLength:128};
const defs = [
  ['mission_create','Create a simulated mission.',obj({objective:{type:'string',enum:['email.review','service.review']}}),false],
  ['mission_preview','Preview your simulated mission.',obj({missionId:id}),false],
  ['mission_status','Read your simulated mission status.',obj({missionId:id}),false],
  ['mission_stop','Stop your simulated mission.',obj({missionId:id}),false],
  ['email_review_demo','Review synthetic email metadata only.',obj({}),true]
];
export const listTools = () => defs.map(([name,description,inputSchema,readOnlyHint]) =>
  ({name,description,inputSchema:structuredClone(inputSchema),
    annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false,idempotentHint:readOnlyHint}}));
export function createToolDispatcher({engine, verifyRequest}) {
  if (!engine || typeof verifyRequest !== 'function') throw new Error('AUTH_REQUIRED');
  return async function call(name,args,requestContext) {
    const error = code => ({isError:true,content:[{type:'text',text:code}]});
    try {
      // Trusted transport context, never model-supplied identity or scopes.
      const actor = await verifyRequest(requestContext);
      if (!actor || ![actor.tenantId,actor.userId].every(v=>typeof v==='string' && v.trim()) ||
          !Array.isArray(actor.scopes) || !actor.scopes.includes('unidesk:demo'))
        return error('FORBIDDEN');
      const def = defs.find(d=>d[0]===name);
      if (!def) return error('UNKNOWN_TOOL');
      const keys = Object.keys(def[2].properties);
      if (!args || typeof args!=='object' || Array.isArray(args) ||
          Object.keys(args).length!==keys.length || !keys.every(k=>Object.hasOwn(args,k) &&
          typeof args[k]==='string' && args[k].length>0 && args[k].length<=128 &&
          (!def[2].properties[k].enum || def[2].properties[k].enum.includes(args[k]))))
        return error('INVALID_ARGUMENTS');
      let result;
      switch(name) {
        case 'mission_create': result=engine.create(actor,args.objective); break;
        case 'mission_preview': result=engine.preview(actor,args.missionId); break;
        case 'mission_status': result=engine.status(actor,args.missionId); break;
        case 'mission_stop': result=engine.stop(actor,args.missionId); break;
        case 'email_review_demo':
          result={synthetic:true,realExecution:false,messages:[
            {id:'demo-1',subject:'Invoice review (fictional)',priority:'normal'},
            {id:'demo-2',subject:'Meeting request (fictional)',priority:'normal'}]};
      }
      return {content:[{type:'text',text:JSON.stringify(result)}]};
    } catch {
      return error('REQUEST_REJECTED');
    }
  };
}
