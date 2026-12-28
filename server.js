const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const verifier=process.env.LOGIN_VERIFIER;

const PUBLIC_DIR=path.join(__dirname,'public')
const file=path.join(__dirname,'state.json')
if(!verifier)throw Error('Missing credentials')
let {roster:PEER_ROSTER,submissions:peerEvalSubmissions,version}=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{roster:[],submissions:[],version:crypto.randomUUID()}
function save(roster,submissions,v){
 fs.writeFileSync(file+'.tmp',JSON.stringify({roster,submissions,version:v}))
 fs.renameSync(file+'.tmp',file)
 PEER_ROSTER=roster;peerEvalSubmissions=submissions;version=v
}
const server=http.createServer(async(req,res)=>{
try{
 const url=new URL(req.url,'http://localhost')
 const route=url.pathname
 if(route==='/'||route==='/peer-eval')return serveFile(res,path.join(PUBLIC_DIR,'peer-eval.html'))
 if(['/api/peer-eval/roster','/api/peer-eval/submit'].includes(route)){
 if(hashVoter('access:'+String(req.headers['x-class']))!==process.env.CLASS_VERIFIER)return sendJson(res,{error:'请使用教师分享的完整链接进入。'},403)
 }else{
 const login=Buffer.from((req.headers.authorization||'').slice(6),'base64').toString(); if(hashVoter('login:'+login)!==verifier){
 res.setHeader('WWW-Authenticate','Basic realm="Teacher"');return sendJson(res,{error:'请使用教师账号登录'},401)}
 req.shareKey=hashVoter('share:'+login)
 if(req.method==='POST'&&req.headers['x-manage']!=='1')return sendJson(res,{},403)
 }
 if(route==='/peer-eval-teacher')return serveFile(res,path.join(PUBLIC_DIR,'peer-eval-teacher.html'))
 if(route==='/api/peer-eval/import'&&req.method==='POST'){
 const body=await readJson(req,8000000)
 const roster=await parseRoster(body)
 if(!body.publish)return sendJson(res,{roster,version})
 if(version!==body.version)return sendJson(res,{error:'名单已变动，请重新预览。'},409)
 if(peerEvalSubmissions.length)return sendJson(res,{error:'已有评分，请先导出 CSV，再清空互评后更换名单。'},409)
 save(roster,[],crypto.randomUUID());return sendJson(res,{ok:true})
 }
  if (req.method === "GET" && url.pathname === "/api/peer-eval/roster") {
    return sendJson(res, { roster: PEER_ROSTER,version });
  }

  if (req.method === "POST" && url.pathname === "/api/peer-eval/submit") {
    try {
      const body = await readJson(req);
      if(body.version!==version)return sendJson(res,{error:"名单已更新，请重新评分。"},409); const group = Number(body.group);
      const groupInfo = PEER_ROSTER.find((item) => item.group === group);
      const isLeader = Boolean(body.isLeader);
      const voterId = String(body.voterId || "");
      const ratings = Array.isArray(body.ratings) ? body.ratings : [];

      if (!groupInfo) {
        return sendJson(res, { error: "请选择有效组号。" }, 400);
      }
      if (voterId.length < 12) {
        return sendJson(res, { error: "匿名评分标识无效，请刷新页面后重试。" }, 400);
      }
      if (ratings.length !== groupInfo.members.length) {
        return sendJson(res, { error: "请为本组所有成员评分。" }, 400);
      }

      const normalizedRatings = groupInfo.members.map((name) => {
        const rating = ratings.find((item) => item.name === name);
        const score = rating?.score;
        if (!Number.isInteger(score) || score < 0 || score > 10) {
          throw new Error("invalid score");
        }
        return { name, score };
      });

      const voterHash = hashVoter(voterId).slice(0, 16);
      const existing = peerEvalSubmissions.find((item) => item.group === group && item.voterHash === voterHash);
      const nextSubmission = {
        id: existing ? existing.id : crypto.randomUUID(),
        group,
        isLeader,
        voterHash,
        ratings: normalizedRatings,
        submittedAt: new Date().toISOString()
      };

      save(PEER_ROSTER,[...peerEvalSubmissions.filter(x=>x!==existing),nextSubmission],version);
      return sendJson(res, { ok: true, updated: Boolean(existing) });
    } catch {
      return sendJson(res, { error: "提交失败，请检查分数是否为 0-10 的整数。" }, 400);
    }
  }

  if (req.method === "GET" && url.pathname === "/api/peer-eval/stats") {
    return sendJson(res, {...buildPeerEvalStats(),key:req.shareKey,version});
  }

  if (req.method === "GET" && url.pathname === "/api/peer-eval/csv") {
    return sendCsv(res, buildPeerEvalCsv(), "peer-eval-details.csv");
  }

  if (req.method === "POST" && url.pathname === "/api/peer-eval/reset") {
    save(PEER_ROSTER,[],crypto.randomUUID());
    return sendJson(res, { ok: true });
  }


sendJson(res,{},404)
}catch(e){sendJson(res,{error:e.hint||'处理失败，请检查文件格式和内容。'},400)}
})
server.listen(PORT,'0.0.0.0')
async function parseRoster(body){
 const fail=hint=>{throw Object.assign(Error(),{hint})}
 let rows=[]
 if(body.xlsx){
  const book=new (require('exceljs').Workbook)()
  await book.xlsx.load(Buffer.from(body.xlsx,'base64'))
  book.worksheets[0].eachRow(row=>rows.push([row.getCell(1).text,row.getCell(2).text]))
 }else{
  const text=body.text.trim()
  rows=require('csv-parse/sync').parse(text,{delimiter:text.includes('\t')?'\t':',',skip_empty_lines:true,relax_column_count:true,bom:true})
 }
 const groups=new Map()
 let last
 for(const [i,row] of rows.entries()){
  let [g='',name='']=row.map(x=>String(x).trim())
  if(!g&&!name)continue
  if(!i&&/姓名|名字|成员/.test(name)&&g.includes('组'))continue
  if(!g&&last)g=String(last)
  let m=g.match(/^(?:第\s*)?(\d{1,5})\s*(?:小?组)?$/)
  if(!m||!Number(m[1]))fail('第 '+(i+1)+' 行组号有误，请使用数字组号。')
  if(!name||name.length>60||/^[=+@-]|[\x00-\x1f]/.test(name))fail('第 '+(i+1)+' 行姓名无效。')
  last=Number(m[1])
  if(!groups.has(last))groups.set(last,new Set())
  if(groups.get(last).has(name))fail('第 '+last+' 组存在重名，请在姓名后加编号区分。')
  groups.get(last).add(name)
 }
 if(!groups.size)fail('未找到学生，请检查前两列是否为组号和姓名。')
 return [...groups].sort((a,b)=>a[0]-b[0]).map(([group,members])=>({group,members:[...members]}))
}
function readJson(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        req.destroy();
        reject(new Error("Request too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(data));
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    res.writeHead(200, {
      "Content-Type": getContentType(filePath),
      "Cache-Control": "no-store"
    });
    res.end(data);
  });
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  }[ext] || "application/octet-stream";
}

function hashVoter(voterId) {
  return crypto.createHash("sha256").update(voterId).digest("hex");
}

function buildPeerEvalStats() {
  const groups = PEER_ROSTER.map((groupInfo) => {
    const submissions = peerEvalSubmissions.filter((item) => item.group === groupInfo.group);
    const memberStats = groupInfo.members.map((name) => {
      const scores = submissions
        .map((submission) => submission.ratings.find((rating) => rating.name === name))
        .filter(Boolean)
        .map((rating) => rating.score);
      const total = scores.reduce((sum, score) => sum + score, 0);
      return {
        name,
        count: scores.length,
        average: scores.length ? Number((total / scores.length).toFixed(2)) : 0,
        scores
      };
    });

    return {
      group: groupInfo.group,
      members: groupInfo.members,
      submissionCount: submissions.length,
      leaderCount: submissions.filter((item) => item.isLeader).length,
      memberStats
    };
  });

  return {
    roster: PEER_ROSTER,
    groups,
    submissions: peerEvalSubmissions.map((submission) => ({
      id: submission.id,
      group: submission.group,
      isLeader: submission.isLeader,
      voterHash: submission.voterHash,
      submittedAt: submission.submittedAt,
      ratings: submission.ratings
    })),
    totalSubmissions: peerEvalSubmissions.length,
    updatedAt: new Date().toLocaleString("zh-CN", { hour12: false })
  };
}

function buildPeerEvalCsv() {
  const rows = [[
    "提交ID",
    "匿名评分ID",
    "评分者组号",
    "是否组长",
    "被评分同学",
    "分数",
    "提交时间"
  ]];

  for (const submission of peerEvalSubmissions) {
    for (const rating of submission.ratings) {
      rows.push([
        submission.id,
        submission.voterHash,
        `第${submission.group}组`,
        submission.isLeader ? "是" : "否",
        rating.name,
        String(rating.score),
        new Date(submission.submittedAt).toLocaleString("zh-CN", { hour12: false })
      ]);
    }
  }

  return "\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function sendCsv(res, content, filename) {
  res.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store"
  });
  res.end(content);
}

