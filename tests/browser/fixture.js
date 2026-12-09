const adminId = '11111111-1111-4111-8111-111111111111';
export const item = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  main_category: 'أقمشة',
  sub_category: 'قطن',
  item_name: 'خامة تجريبية',
  color_code: '101',
  color_name: 'أبيض',
  unit_type: 'kg',
  is_active: true,
  image_path: null,
  created_at: '2026-01-01T00:00:00Z',
  balance_main: 20,
  balance_rolls: 10,
};

/** Replace only the API boundary; execute the real application modules and DOM. */
export async function mockBackend(
  page,
  { role = 'admin', signedIn = true, permissions = {}, materialRows = [item], tableRows = {} } = {},
) {
  await page.route('**/js/supabaseRaw.js*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
    const user=${signedIn ? JSON.stringify({ id: adminId, email: 'test@example.invalid' }) : 'null'};
    const member={user_id:${JSON.stringify(adminId)},display_name:'حساب الاختبار',role:${JSON.stringify(role)},is_active:true,permissions:${JSON.stringify(permissions)}};
    const tables={items:${JSON.stringify(materialRows)},inventory_balances:${JSON.stringify(materialRows)},app_members:[member],printed_mariages:[],...${JSON.stringify(tableRows)}};
    function query(table){let single=false;const chain=new Proxy({}, {get(_,key){
      if(key==='then')return (resolve,reject)=>Promise.resolve({data:single?(tables[table]?.[0]||null):(tables[table]||[]),error:null,count:tables[table]?.length||0}).then(resolve,reject);
      if(key==='single'||key==='maybeSingle')return ()=>{single=true;return chain;};
      return ()=>chain;
    }});return chain;}

    function archiveRpc(name,args){
      const groups=tables.stock_entry_groups||[],moves=tables.stock_moves||[];
      if(name==='archive_stock_list'){
        const f=args.p_filters, found=groups.filter(g=>(!g.type||g.type===f.kind)&&(!f.id||g.id===f.id)&&(f.scope==='all'||Boolean(g.is_archived)===(f.scope==='archived')));
        const lines=moves.filter(m=>found.some(g=>g.id===m.entry_group_id)).map(m=>({...m,items:m.items||tables.items.find(i=>i.id===m.item_id)}));
        return Promise.resolve({data:{groups:found,moves:lines,summary:{groups:found.length,lines:lines.length,rolls:0,kg:0,metres:0}},error:null});
      }
      if(name==='archive_report_options')return Promise.resolve({data:{categories:tables.items.map(i=>({main_category:i.main_category,sub_category:i.sub_category})),staff:groups,parties:groups},error:null});
      if(name==='archive_report_moves'){
        tables.report_moves=moves.map(m=>({...m,items:m.items||tables.items.find(i=>i.id===m.item_id),group_data:groups.find(g=>g.id===m.entry_group_id)}));return query('report_moves');
      }
      if(name==='archive_preview')return Promise.resolve({data:{token:'empty',summary:{groups:0,lines:0,kg:0,metres:0,rolls:0},matching:0,rows:[],excluded:{}},error:null});
      if(name==='archive_history')return Promise.resolve({data:{summary:{},batches:[],events:[]},error:null});
      return Promise.resolve({data:null,error:null});
    }
    export const SUPABASE_URL='https://example.invalid';export const SUPABASE_ANON_KEY='public-test-key';
    export const hadSession=false, watchSharedSession=()=>{}, loginClient=()=>supabase, finishLogin=()=>{};
    export const supabase={from:query,rpc:(name,args)=>globalThis.mockBalanceRpc ? globalThis.mockBalanceRpc(name,args) : name==='archive_finance_register'?query('finance_sales_register'):name==='finance_contact_directory'?query('business_contacts'):archiveRpc(name,args),functions:{invoke:async()=>({data:{users:[],events:[]},error:null})},auth:{
      getSession:async()=>({data:{session:user?{user}:null},error:null}),getUser:async()=>({data:{user},error:null}),
      onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null}),
      signInWithPassword:async()=>({error:null}),resetPasswordForEmail:async()=>({error:null}),updateUser:async()=>({error:null})
    },storage:{from:()=>({getPublicUrl:path=>({data:{publicUrl:'https://example.invalid/'+path}})})}};
    export const createClient=()=>supabase;
  `,
    }),
  );
  await page.route(/^https:\/\//, (route) => route.abort());
}
