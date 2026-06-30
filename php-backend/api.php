<?php
/* ================================================================== *
 *  api.php · Airflow – PHP-Backend (Webhosting-Variante, ohne Node)
 *  Front-Controller für /api/* (per .htaccess umgeschrieben).
 *  Speicher: JSON-Dateien in ./data. Sync: HTTP-Polling (Client).
 *  Der Spiel-Reducer läuft im Client; PHP prüft nur Auth + Rechte
 *  und speichert den vom Client berechneten Stand (mit Versions-Check).
 * ================================================================== */
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$ROOT  = __DIR__;
$DATA  = $ROOT . '/data';
if (!is_dir($DATA)) @mkdir($DATA, 0775, true);
$BOARD = $DATA . '/board.json';
$USERS = $DATA . '/users.json';
$SESS  = $DATA . '/sessions.json';

$DEFAULT_CONFIG = ["title"=>"Rundflug-Dispatch","subtitle"=>"Open Airport Freiburg","eventName"=>""];
$VALID_ROLES    = ["admin","dispatch","groundcrew","kasse","viewer"];
$SESSION_TTL    = 12*60*60;

function jexit($code, $obj){
  http_response_code($code);
  echo json_encode($obj, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}
function body(){ $j = json_decode(file_get_contents('php://input'), true); return is_array($j) ? $j : []; }
function readJson($f, $def){ if(!file_exists($f)) return $def; $j = json_decode(@file_get_contents($f), true); return $j===null ? $def : $j; }
function writeJson($f, $d){ file_put_contents($f, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT), LOCK_EX); }

/* ---------------- Benutzer ---------------- */
$users = readJson($USERS, null);
if (!$users || !is_array($users) || count($users)===0) {
  $users = [[
    "id"=>bin2hex(random_bytes(8)), "username"=>"admin",
    "passwordHash"=>password_hash("admin", PASSWORD_DEFAULT),
    "role"=>"admin", "createdAt"=>date('c'),
  ]];
  writeJson($USERS, $users);
}
function saveUsers(){ global $USERS, $users; writeJson($USERS, array_values($users)); }
function findUserById($id){ global $users; foreach($users as $u){ if($u['id']===$id) return $u; } return null; }
function findUserByName($n){ global $users; $n=strtolower((string)$n); foreach($users as $u){ if(strtolower($u['username'])===$n) return $u; } return null; }
function publicUser($u){ return ["id"=>$u['id'],"username"=>$u['username'],"role"=>$u['role'],"createdAt"=>($u['createdAt']??null)]; }
function countAdmins(){ global $users; $c=0; foreach($users as $u){ if($u['role']==='admin') $c++; } return $c; }

/* ---------------- Sessions ---------------- */
function loadSessions(){ global $SESS; $s=readJson($SESS, []); return is_array($s)?$s:[]; }
function saveSessions($s){ global $SESS; writeJson($SESS, $s); }
function createSession($userId){ global $SESSION_TTL; $s=loadSessions(); $now=time();
  foreach($s as $t=>$e){ if(($e['expires']??0) < $now) unset($s[$t]); }
  $token=bin2hex(random_bytes(24));
  $s[$token]=["userId"=>$userId,"expires"=>$now+$SESSION_TTL,"lastSeen"=>$now];
  saveSessions($s); return $token; }
function sessionUser($token){ if(!$token) return null; $s=loadSessions(); if(!isset($s[$token])) return null;
  if(($s[$token]['expires']??0) < time()){ unset($s[$token]); saveSessions($s); return null; }
  return findUserById($s[$token]['userId']); }
function touchSession($token){ $s=loadSessions(); if(isset($s[$token])){ $s[$token]['lastSeen']=time(); saveSessions($s); } }
function deleteSession($token){ $s=loadSessions(); if(isset($s[$token])){ unset($s[$token]); saveSessions($s); } }
function bearer(){ $h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
  if (stripos($h, 'Bearer ') === 0) return trim(substr($h, 7)); return ''; }
function requireAuth(){ $u = sessionUser(bearer()); if(!$u) jexit(401, ["error"=>"Nicht angemeldet"]); return $u; }

/* ---------------- Board-Stand ---------------- */
function loadState(){ global $BOARD, $DEFAULT_CONFIG; $raw=readJson($BOARD, null);
  if (is_array($raw) && isset($raw['fleet']) && is_array($raw['fleet']))
    return ["version"=>intval($raw['version']??1), "fleet"=>$raw['fleet'], "config"=>array_merge($DEFAULT_CONFIG, (array)($raw['config']??[]))];
  return ["version"=>1, "fleet"=>[], "config"=>$DEFAULT_CONFIG]; }

/* ---------------- Rechte ---------------- */
$ACTION_RIGHTS = [
  "addBacklog"=>["dispatch","kasse"], "startNow"=>["dispatch","kasse"],
  "addPassenger"=>["dispatch","kasse"], "removePassenger"=>["dispatch","kasse"], "removeBacklog"=>["dispatch","kasse"],
  "pullToBriefing"=>["dispatch","groundcrew"], "takeoff"=>["dispatch","groundcrew"], "land"=>["dispatch","groundcrew"],
  "cancelActive"=>["dispatch","groundcrew"], "toggleAus"=>["dispatch","groundcrew"],
  "moveGroup"=>["dispatch"], "addBlock"=>["dispatch"], "removeBlock"=>["dispatch"], "setConfig"=>["dispatch"],
  "saveAircraft"=>[], "createAircraft"=>[], "removeAircraft"=>[], "reset"=>[], "importFleet"=>[], "endOfDay"=>[],
];
function mayPerform($role,$type){ global $ACTION_RIGHTS; if($role==='admin') return true; $a=$ACTION_RIGHTS[$type]??null; return is_array($a) && in_array($role,$a,true); }

/* ---------------- Routing ---------------- */
$route  = trim($_GET['__route'] ?? '', '/');
$method = $_SERVER['REQUEST_METHOD'];
$seg    = $route==='' ? [] : explode('/', $route);

if ($route==='branding' && $method==='GET'){
  $st=loadState();
  jexit(200, ["title"=>($st['config']['title']??$GLOBALS['DEFAULT_CONFIG']['title']), "subtitle"=>($st['config']['subtitle']??"")]);
}

if ($route==='login' && $method==='POST'){
  $b=body(); $u=findUserByName($b['username']??'');
  if (!$u || !password_verify((string)($b['password']??''), $u['passwordHash']))
    jexit(401, ["error"=>"Benutzername oder Passwort falsch"]);
  $t=createSession($u['id']);
  jexit(200, ["token"=>$t,"role"=>$u['role'],"username"=>$u['username'],"userId"=>$u['id']]);
}

if ($route==='logout' && $method==='POST'){ deleteSession(bearer()); jexit(200, ["ok"=>true]); }

if ($route==='state' && $method==='GET'){
  $u=requireAuth(); touchSession(bearer()); $st=loadState();
  jexit(200, ["version"=>$st['version'],"fleet"=>$st['fleet'],"config"=>$st['config'],
              "role"=>$u['role'],"username"=>$u['username'],"userId"=>$u['id']]);
}

if ($route==='presence' && $method==='GET'){
  $u=requireAuth();
  if ($u['role']!=='admin') jexit(200, ["users"=>[]]);
  $s=loadSessions(); $now=time(); $seen=[]; $out=[];
  foreach($s as $e){
    if (($now-($e['lastSeen']??0)) <= 15){
      $uu=findUserById($e['userId']??'');
      if ($uu && !isset($seen[$uu['id']])){ $seen[$uu['id']]=1; $out[]=["username"=>$uu['username'],"role"=>$uu['role']]; }
    }
  }
  usort($out, function($a,$b){ return strcmp($a['username'],$b['username']); });
  jexit(200, ["users"=>$out]);
}

if ($route==='action' && $method==='POST'){
  global $BOARD, $DEFAULT_CONFIG;
  $u=requireAuth(); touchSession(bearer());
  $b=body(); $type=$b['type']??'';
  if (!is_string($type) || $type==='') jexit(400, ["error"=>"Ungültige Aktion"]);
  if (!mayPerform($u['role'], $type)) jexit(403, ["error"=>"Nicht erlaubt"]);

  $fp=fopen($BOARD, 'c+'); if(!$fp) jexit(500, ["error"=>"Speicher nicht beschreibbar"]);
  flock($fp, LOCK_EX);
  $cur=stream_get_contents($fp); $curState=json_decode($cur, true);
  if (!is_array($curState) || !isset($curState['fleet'])) $curState=["version"=>1,"fleet"=>[],"config"=>$DEFAULT_CONFIG];

  $base=$b['baseVersion']??null;
  if ($base!==null && intval($base)!==intval($curState['version']??1)){
    flock($fp, LOCK_UN); fclose($fp);
    jexit(409, ["error"=>"conflict","version"=>intval($curState['version']??1),
                "fleet"=>$curState['fleet'],"config"=>array_merge($DEFAULT_CONFIG,(array)($curState['config']??[]))]);
  }
  $newFleet  = (array_key_exists('fleet',$b)  && is_array($b['fleet']))  ? $b['fleet']  : ($curState['fleet']??[]);
  $newConfig = (array_key_exists('config',$b) && is_array($b['config'])) ? array_merge($DEFAULT_CONFIG,$b['config']) : array_merge($DEFAULT_CONFIG,(array)($curState['config']??[]));
  $newState  = ["version"=>intval($curState['version']??1)+1, "fleet"=>$newFleet, "config"=>$newConfig];

  ftruncate($fp,0); rewind($fp);
  fwrite($fp, json_encode($newState, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
  fflush($fp); flock($fp, LOCK_UN); fclose($fp);
  jexit(200, $newState);
}

/* ---------------- Benutzerverwaltung ---------------- */
if (($seg[0]??'')==='users'){
  $u=requireAuth();
  if (count($seg)===1 && $method==='GET'){
    if ($u['role']!=='admin') jexit(403, ["error"=>"Nur für Admins"]);
    jexit(200, array_map('publicUser', array_values($users)));
  }
  if (count($seg)===1 && $method==='POST'){
    if ($u['role']!=='admin') jexit(403, ["error"=>"Nur für Admins"]);
    $b=body(); $un=trim((string)($b['username']??'')); $pw=(string)($b['password']??''); $role=$b['role']??'';
    if ($un==='' || $pw==='') jexit(400, ["error"=>"Name und Passwort erforderlich"]);
    if (!in_array($role,$VALID_ROLES,true)) jexit(400, ["error"=>"Ungültige Rolle"]);
    if (findUserByName($un)) jexit(400, ["error"=>"Benutzername bereits vergeben"]);
    $nu=["id"=>bin2hex(random_bytes(8)),"username"=>$un,"passwordHash"=>password_hash($pw,PASSWORD_DEFAULT),"role"=>$role,"createdAt"=>date('c')];
    $users[]=$nu; saveUsers();
    jexit(201, publicUser($nu));
  }
  $id=$seg[1]??'';
  if (count($seg)===2 && $method==='DELETE'){
    if ($u['role']!=='admin') jexit(403, ["error"=>"Nur für Admins"]);
    $t=findUserById($id); if(!$t) jexit(404, ["error"=>"Benutzer nicht gefunden"]);
    if ($t['id']===$u['id']) jexit(400, ["error"=>"Eigenes Konto kann nicht gelöscht werden"]);
    if ($t['role']==='admin' && countAdmins()<=1) jexit(400, ["error"=>"Letzter Admin kann nicht gelöscht werden"]);
    $users=array_values(array_filter($users, function($x) use ($id){ return $x['id']!==$id; })); saveUsers();
    $sx=loadSessions(); foreach($sx as $tk=>$e){ if(($e['userId']??'')===$id) unset($sx[$tk]); } saveSessions($sx);
    jexit(200, ["ok"=>true]);
  }
  if (count($seg)===3 && $seg[2]==='role' && $method==='PUT'){
    if ($u['role']!=='admin') jexit(403, ["error"=>"Nur für Admins"]);
    $b=body(); $role=$b['role']??''; if(!in_array($role,$VALID_ROLES,true)) jexit(400, ["error"=>"Ungültige Rolle"]);
    $idx=null; foreach($users as $i=>$x){ if($x['id']===$id){ $idx=$i; break; } }
    if ($idx===null) jexit(404, ["error"=>"Benutzer nicht gefunden"]);
    if ($users[$idx]['role']==='admin' && $role!=='admin' && countAdmins()<=1) jexit(400, ["error"=>"Letzter Admin kann nicht herabgestuft werden"]);
    $users[$idx]['role']=$role; saveUsers();
    jexit(200, ["ok"=>true]);
  }
  if (count($seg)===3 && $seg[2]==='password' && $method==='PUT'){
    if ($u['role']!=='admin' && $u['id']!==$id) jexit(403, ["error"=>"Nicht erlaubt"]);
    $b=body(); $np=(string)($b['newPassword']??''); if(strlen($np)<4) jexit(400, ["error"=>"Mindestens 4 Zeichen"]);
    $idx=null; foreach($users as $i=>$x){ if($x['id']===$id){ $idx=$i; break; } }
    if ($idx===null) jexit(404, ["error"=>"Benutzer nicht gefunden"]);
    $users[$idx]['passwordHash']=password_hash($np,PASSWORD_DEFAULT); saveUsers();
    jexit(200, ["ok"=>true]);
  }
  jexit(404, ["error"=>"Unbekannt"]);
}

jexit(404, ["error"=>"Route nicht gefunden"]);
