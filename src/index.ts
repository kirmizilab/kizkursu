interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  JWT_SECRET: string;
  BOOTSTRAP_SECRET: string;
  APP_NAME: string;
}

type Role = "admin" | "teacher" | "student" | "security";
type Session = { sub: string; role: Role; name: string; exp: number };

const enc = new TextEncoder();
const json = (x: unknown, status = 200) =>
  new Response(JSON.stringify(x), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
const id = () => crypto.randomUUID();
const b64 = (u: Uint8Array) =>
  btoa(String.fromCharCode(...u))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unb64 = (s: string) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return b64(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value))),
  );
}

async function makeToken(env: Env, payload: Session) {
  const header = b64(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64(enc.encode(JSON.stringify(payload)));
  return `${header}.${body}.${await hmac(env.JWT_SECRET, `${header}.${body}`)}`;
}

async function verify(env: Env, token: string): Promise<Session | null> {
  try {
    const [header, payload, signature] = token.split(".");
    if (!header || !payload || !signature) return null;
    if ((await hmac(env.JWT_SECRET, `${header}.${payload}`)) !== signature)
      return null;
    const session = JSON.parse(
      new TextDecoder().decode(unb64(payload)),
    ) as Session;
    return session.exp > Date.now() / 1000 ? session : null;
  } catch {
    return null;
  }
}

async function pwd(password: string, salt?: Uint8Array) {
  const actualSalt = salt || crypto.getRandomValues(new Uint8Array(16));
  const saltBuffer = new Uint8Array(actualSalt).buffer;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const value = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBuffer,
      iterations: 100000,
    },
    key,
    256,
  );
  return { hash: b64(new Uint8Array(value)), salt: b64(actualSalt) };
}

async function data(request: Request) {
  try {
    return (await request.json()) as Record<string, any>;
  } catch {
    return {};
  }
}

async function auth(request: Request, env: Env, roles?: Role[]) {
  const raw = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const session = raw ? await verify(env, raw) : null;
  return session && (!roles || roles.includes(session.role)) ? session : null;
}

async function audit(
  request: Request,
  env: Env,
  userId: string,
  action: string,
  entity: string,
  entityId: string,
  detail: unknown,
) {
  await env.DB.prepare(
    "INSERT INTO audit_logs(id,user_id,action,entity,entity_id,detail,ip) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      id(),
      userId,
      action,
      entity,
      entityId,
      JSON.stringify(detail),
      request.headers.get("cf-connecting-ip"),
    )
    .run();
}

function validStudent(body: any, editing = false) {
  const errors: string[] = [];
  
  if (!body.fullName?.trim()) errors.push("Ad soyad zorunludur.");
  if (!body.studentNo?.trim()) errors.push("Öğrenci numarası zorunludur.");
  if (!body.email?.includes("@")) errors.push("Geçerli e-posta zorunludur.");
  if (body.password && body.password.length < 8)
    errors.push("Parola en az 8 karakter olmalıdır.");
  return errors;
}

function validTeacher(body: any, editing = false) {
  const errors: string[] = [];
  if (!editing && !body.password) errors.push("Geçici parola zorunludur.");
  if (!body.fullName?.trim()) errors.push("Ad soyad zorunludur.");
  if (!body.email?.includes("@")) errors.push("Geçerli e-posta zorunludur.");
  if (!body.branch?.trim()) errors.push("Branş zorunludur.");
  if (body.password && body.password.length < 8)
    errors.push("Parola en az 8 karakter olmalıdır.");
  return errors;
}

async function api(request: Request, env: Env, url: URL) {
  const path = url.pathname;

  if (path === "/api/health") return json({ ok: true, app: env.APP_NAME });

  if (path === "/api/setup" && request.method === "POST") {
    if (request.headers.get("x-bootstrap-secret") !== env.BOOTSTRAP_SECRET)
      return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    const count = await env.DB.prepare(
      "SELECT count(*) n FROM users u JOIN roles r ON r.id=u.role_id WHERE r.code='admin'",
    ).first<any>();
    if (count?.n)
      return json({ error: "İlk yönetici zaten oluşturulmuş" }, 409);
    const password = await pwd(body.password);
    const userId = id();
    await env.DB.prepare(
      "INSERT INTO users(id,email,full_name,password_hash,password_salt,role_id) SELECT ?,?,?,?,?,id FROM roles WHERE code='admin'",
    )
      .bind(
        userId,
        body.email.toLowerCase(),
        body.fullName,
        password.hash,
        password.salt,
      )
      .run();
    return json({ ok: true }, 201);
  }

  if (path === "/api/login" && request.method === "POST") {
    const body = await data(request);
    const user = await env.DB.prepare(
      "SELECT u.*,r.code role FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(email)=lower(?) AND active=1",
    )
      .bind(body.email || "")
      .first<any>();
    if (!user) return json({ error: "E-posta veya parola hatalı" }, 401);
    const password = await pwd(body.password || "", unb64(user.password_salt));
    if (password.hash !== user.password_hash)
      return json({ error: "E-posta veya parola hatalı" }, 401);
    return json({
      token: await makeToken(env, {
        sub: user.id,
        role: user.role,
        name: user.full_name,
        exp: Math.floor(Date.now() / 1000) + 28800,
      }),
      user: { name: user.full_name, role: user.role, mustChangePassword: Boolean(user.must_change_password) },
    });
  }


  /* Vakif Site Basvuru v15 */
  if (path === "/api/public/applications" && request.method === "POST") {
    const b = await data(request);
    if (b.website) return json({ ok: true }, 201);
    const programs = ["Kız Kur'an Kursu", "Yaygın Eğitim Çalışmaları", "Online Kur'an Eğitimi", "Şehbal Hanımlar Merkezi"];
    const fullName = String(b.fullName || "").trim().slice(0, 120);
    const phone = String(b.phone || "").trim().slice(0, 30);
    const email = String(b.email || "").trim().slice(0, 120);
    if (!programs.includes(b.program)) return json({ error: "Geçerli bir program seçin." }, 400);
    if (fullName.length < 3) return json({ error: "Ad soyad zorunludur." }, 400);
    if (phone.replace(/\D/g, "").length < 7) return json({ error: "Geçerli bir telefon girin." }, 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "E-posta adresi geçersiz." }, 400);
    if (b.consent !== true) return json({ error: "Kişisel veri onayı zorunludur." }, 400);
    const ip = request.headers.get("cf-connecting-ip") || "local";
    const recent = await env.DB.prepare("SELECT count(*) n FROM public_applications WHERE ip=? AND created_at > datetime('now','-10 minutes')").bind(ip).first<any>();
    if ((recent?.n || 0) >= 5) return json({ error: "Çok fazla başvuru gönderildi. Lütfen biraz sonra tekrar deneyin." }, 429);
    await env.DB.prepare("INSERT INTO public_applications(id,program,full_name,phone,email,age_group,message,consent,ip) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(id(), b.program, fullName, phone, email || null, String(b.ageGroup || "").slice(0, 20) || null, String(b.message || "").trim().slice(0, 1000) || null, 1, ip).run();
    return json({ ok: true }, 201);
  }
  if (path === "/api/public/applications" && request.method === "GET") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const rows = await env.DB.prepare("SELECT id,program,full_name,phone,email,age_group,message,status,created_at FROM public_applications ORDER BY created_at DESC LIMIT 500").all();
    return json(rows.results);
  }

  const me = await auth(request, env);
  if (!me) return json({ error: "Oturum gerekli" }, 401);
  if (path === "/api/me") { const u=await env.DB.prepare("SELECT must_change_password FROM users WHERE id=?").bind(me.sub).first<any>(); return json({...me,mustChangePassword:Boolean(u?.must_change_password)}); }

  if (path === "/api/dashboard") {
    const active = await env.DB.prepare(
      "SELECT count(*) n FROM students WHERE status='active'",
    ).first<any>();
    const passive = await env.DB.prepare(
      "SELECT count(*) n FROM students WHERE status='passive'",
    ).first<any>();
    const total = await env.DB.prepare(
      "SELECT count(*) n FROM students",
    ).first<any>();
    const teachers = await env.DB.prepare(
      "SELECT count(*) n FROM teachers",
    ).first<any>();
    return json({
      active: active?.n || 0,
      passive: passive?.n || 0,
      total: total?.n || 0,
      teachers: teachers?.n || 0,
    });
  }

  if (path === "/api/students" && request.method === "GET") {
    if (!(await auth(request, env, ["admin", "security"])))
      return json({ error: "Yetkisiz" }, 403);
    const q = (url.searchParams.get("q") || "").trim();
    const status = url.searchParams.get("status") || "all";
    const like = `%${q}%`;
    let sql = `SELECT s.id,s.user_id,s.student_no,s.birth_date,s.phone,s.guardian_name,s.guardian_phone,s.address,s.notes,s.status,s.created_at,u.full_name,u.email,u.active user_active FROM students s JOIN users u ON u.id=s.user_id WHERE (u.full_name LIKE ? OR s.student_no LIKE ? OR u.email LIKE ? OR ifnull(s.guardian_name,'') LIKE ?)`;
    const args: any[] = [like, like, like, like];
    if (status !== "all") {
      sql += " AND s.status=?";
      args.push(status);
    }
    sql += " ORDER BY u.full_name LIMIT 500";
    return json(
      (
        await env.DB.prepare(sql)
          .bind(...args)
          .all()
      ).results,
    );
  }

  if (path === "/api/students" && request.method === "POST") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    const errors = validStudent(body);
    if (errors.length) return json({ error: errors.join(" ") }, 400);
    const userId = id();
    const studentId = id();
    const password = await pwd("12345678");
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO users(id,email,full_name,password_hash,password_salt,role_id,active,must_change_password) SELECT ?,?,?,?,?,id,1,1 FROM roles WHERE code='student'",
        ).bind(
          userId,
          body.email.trim().toLowerCase(),
          body.fullName.trim(),
          password.hash,
          password.salt,
        ),
        env.DB.prepare(
          "INSERT INTO students(id,user_id,student_no,birth_date,phone,guardian_name,guardian_phone,address,notes,status) VALUES(?,?,?,?,?,?,?,?,?,?)",
        ).bind(
          studentId,
          userId,
          body.studentNo.trim(),
          body.birthDate || null,
          body.phone || null,
          body.guardianName || null,
          body.guardianPhone || null,
          body.address || null,
          body.notes || null,
          body.status || "active",
        ),
      ]);
      await audit(request, env, admin.sub, "CREATE", "student", studentId, {
        studentNo: body.studentNo,
      });
      return json({ id: studentId }, 201);
    } catch {
      return json(
        { error: "E-posta veya öğrenci numarası kullanımda olabilir." },
        409,
      );
    }
  }

  const studentMatch = path.match(/^\/api\/students\/([^/]+)$/);
  if (studentMatch && request.method === "GET") {
    const viewer = await auth(request, env, ["admin", "teacher", "security"]);
    if (!viewer) return json({ error: "Yetkisiz" }, 403);
    if (viewer.role === "teacher") {
      const allowed = await env.DB.prepare(
        "SELECT s.id FROM students s JOIN class_students cs ON cs.student_id=s.id JOIN classes c ON c.id=cs.class_id JOIN teachers t ON t.id=c.teacher_id WHERE s.id=? AND t.user_id=?"
      ).bind(studentMatch[1], viewer.sub).first();
      if (!allowed) return json({ error: "Yetkisiz" }, 403);
    }
    const student = await env.DB.prepare(
      "SELECT s.*,u.full_name,u.email,u.active user_active FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?",
    )
      .bind(studentMatch[1])
      .first();
    return student ? json(student) : json({ error: "Öğrenci bulunamadı" }, 404);
  }

  if (studentMatch && request.method === "PUT") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    const errors = validStudent(body, true);
    if (errors.length) return json({ error: errors.join(" ") }, 400);
    const old = await env.DB.prepare("SELECT user_id FROM students WHERE id=?")
      .bind(studentMatch[1])
      .first<any>();
    if (!old) return json({ error: "Öğrenci bulunamadı" }, 404);
    try {
      const batch = [
        env.DB.prepare(
          "UPDATE users SET full_name=?,email=?,active=? WHERE id=?",
        ).bind(
          body.fullName.trim(),
          body.email.trim().toLowerCase(),
          body.status === "active" ? 1 : 0,
          old.user_id,
        ),
        env.DB.prepare(
          "UPDATE students SET student_no=?,birth_date=?,phone=?,guardian_name=?,guardian_phone=?,address=?,notes=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        ).bind(
          body.studentNo.trim(),
          body.birthDate || null,
          body.phone || null,
          body.guardianName || null,
          body.guardianPhone || null,
          body.address || null,
          body.notes || null,
          body.status || "active",
          studentMatch[1],
        ),
      ];
      if (body.password) {
        const password = await pwd(body.password);
        batch.push(
          env.DB.prepare(
            "UPDATE users SET password_hash=?,password_salt=? WHERE id=?",
          ).bind(password.hash, password.salt, old.user_id),
        );
      }
      await env.DB.batch(batch);
      await audit(
        request,
        env,
        admin.sub,
        "UPDATE",
        "student",
        studentMatch[1],
        {
          studentNo: body.studentNo,
          status: body.status,
        },
      );
      return json({ ok: true });
    } catch {
      return json(
        { error: "E-posta veya öğrenci numarası kullanımda olabilir." },
        409,
      );
    }
  }

  if (path === "/api/teachers" && request.method === "GET") {
    if (!(await auth(request, env, ["admin"])))
      return json({ error: "Yetkisiz" }, 403);
    const q = (url.searchParams.get("q") || "").trim();
    const status = url.searchParams.get("status") || "all";
    const like = `%${q}%`;
    let sql = `SELECT t.id,t.user_id,t.branch,t.phone,t.notes,t.status,t.created_at,t.updated_at,u.full_name,u.email,u.active user_active FROM teachers t JOIN users u ON u.id=t.user_id WHERE (u.full_name LIKE ? OR u.email LIKE ? OR ifnull(t.branch,'') LIKE ? OR ifnull(t.phone,'') LIKE ?)`;
    const args: any[] = [like, like, like, like];
    if (status !== "all") {
      sql += " AND t.status=?";
      args.push(status);
    }
    sql += " ORDER BY u.full_name LIMIT 500";
    return json(
      (
        await env.DB.prepare(sql)
          .bind(...args)
          .all()
      ).results,
    );
  }

  if (path === "/api/teachers" && request.method === "POST") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    const errors = validTeacher(body);
    if (errors.length) return json({ error: errors.join(" ") }, 400);
    const userId = id();
    const teacherId = id();
    const password = await pwd("12345678");
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO users(id,email,full_name,password_hash,password_salt,role_id,active,must_change_password) SELECT ?,?,?,?,?,id,1,1 FROM roles WHERE code='teacher'",
        ).bind(
          userId,
          body.email.trim().toLowerCase(),
          body.fullName.trim(),
          password.hash,
          password.salt,
        ),
        env.DB.prepare(
          "INSERT INTO teachers(id,user_id,branch,phone,notes,status) VALUES(?,?,?,?,?,?)",
        ).bind(
          teacherId,
          userId,
          body.branch.trim(),
          body.phone || null,
          body.notes || null,
          body.status || "active",
        ),
      ]);
      await audit(request, env, admin.sub, "CREATE", "teacher", teacherId, {
        branch: body.branch,
      });
      return json({ id: teacherId }, 201);
    } catch {
      return json({ error: "E-posta kullanımda olabilir." }, 409);
    }
  }

  const teacherMatch = path.match(/^\/api\/teachers\/([^/]+)$/);
  if (teacherMatch && request.method === "GET") {
    if (!(await auth(request, env, ["admin"])))
      return json({ error: "Yetkisiz" }, 403);
    const teacher = await env.DB.prepare(
      "SELECT t.*,u.full_name,u.email,u.active user_active FROM teachers t JOIN users u ON u.id=t.user_id WHERE t.id=?",
    )
      .bind(teacherMatch[1])
      .first();
    return teacher
      ? json(teacher)
      : json({ error: "Öğretmen bulunamadı" }, 404);
  }

  if (teacherMatch && request.method === "PUT") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    const errors = validTeacher(body, true);
    if (errors.length) return json({ error: errors.join(" ") }, 400);
    const old = await env.DB.prepare("SELECT user_id FROM teachers WHERE id=?")
      .bind(teacherMatch[1])
      .first<any>();
    if (!old) return json({ error: "Öğretmen bulunamadı" }, 404);
    try {
      const batch = [
        env.DB.prepare(
          "UPDATE users SET full_name=?,email=?,active=? WHERE id=?",
        ).bind(
          body.fullName.trim(),
          body.email.trim().toLowerCase(),
          body.status === "active" ? 1 : 0,
          old.user_id,
        ),
        env.DB.prepare(
          "UPDATE teachers SET branch=?,phone=?,notes=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        ).bind(
          body.branch.trim(),
          body.phone || null,
          body.notes || null,
          body.status || "active",
          teacherMatch[1],
        ),
      ];
      if (body.password) {
        const password = await pwd(body.password);
        batch.push(
          env.DB.prepare(
            "UPDATE users SET password_hash=?,password_salt=? WHERE id=?",
          ).bind(password.hash, password.salt, old.user_id),
        );
      }
      await env.DB.batch(batch);
      await audit(
        request,
        env,
        admin.sub,
        "UPDATE",
        "teacher",
        teacherMatch[1],
        {
          branch: body.branch,
          status: body.status,
        },
      );
      return json({ ok: true });
    } catch {
      return json({ error: "E-posta kullanımda olabilir." }, 409);
    }
  }

  if (path === "/api/classes" && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const q = (url.searchParams.get("q") || "").trim();
    const status = url.searchParams.get("status") || "all";
    const like = `%${q}%`;
    let sql = `SELECT c.id,c.name,c.term,c.description,c.status,c.created_at,c.updated_at,c.teacher_id,u.full_name teacher_name,
      (SELECT count(*) FROM class_students cs WHERE cs.class_id=c.id) student_count
      FROM classes c LEFT JOIN teachers t ON t.id=c.teacher_id LEFT JOIN users u ON u.id=t.user_id
      WHERE (c.name LIKE ? OR c.term LIKE ? OR ifnull(u.full_name,'') LIKE ?)`;
    const args: any[] = [like, like, like];
    if (session.role === "teacher") {
      sql += " AND t.user_id=?";
      args.push(session.sub);
    }
    if (status !== "all") {
      sql += " AND c.status=?";
      args.push(status);
    }
    sql += " ORDER BY c.term DESC,c.name LIMIT 500";
    return json(
      (
        await env.DB.prepare(sql)
          .bind(...args)
          .all()
      ).results,
    );
  }

  if (path === "/api/classes" && request.method === "POST") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    if (!body.name?.trim() || !body.term?.trim())
      return json({ error: "Sınıf adı ve dönem zorunludur." }, 400);
    if (body.teacherId) {
      const teacher = await env.DB.prepare(
        "SELECT id FROM teachers WHERE id=? AND status='active'",
      )
        .bind(body.teacherId)
        .first();
      if (!teacher) return json({ error: "Aktif öğretmen bulunamadı." }, 400);
    }
    const classId = id();
    try {
      await env.DB.prepare(
        "INSERT INTO classes(id,name,term,teacher_id,description,status) VALUES(?,?,?,?,?,?)",
      )
        .bind(
          classId,
          body.name.trim(),
          body.term.trim(),
          body.teacherId || null,
          body.description || null,
          body.status || "active",
        )
        .run();
      await audit(request, env, admin.sub, "CREATE", "class", classId, {
        name: body.name,
        term: body.term,
      });
      return json({ id: classId }, 201);
    } catch {
      return json(
        { error: "Aynı dönemde bu sınıf adı zaten kullanılıyor olabilir." },
        409,
      );
    }
  }

  const classMatch = path.match(/^\/api\/classes\/([^/]+)$/);
  if (classMatch && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    let sql = `SELECT c.*,u.full_name teacher_name,u.email teacher_email,
      (SELECT count(*) FROM class_students cs WHERE cs.class_id=c.id) student_count
      FROM classes c LEFT JOIN teachers t ON t.id=c.teacher_id LEFT JOIN users u ON u.id=t.user_id WHERE c.id=?`;
    const args: any[] = [classMatch[1]];
    if (session.role === "teacher") {
      sql += " AND t.user_id=?";
      args.push(session.sub);
    }
    const row = await env.DB.prepare(sql)
      .bind(...args)
      .first();
    return row ? json(row) : json({ error: "Sınıf bulunamadı" }, 404);
  }

  if (classMatch && request.method === "PUT") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    if (!body.name?.trim() || !body.term?.trim())
      return json({ error: "Sınıf adı ve dönem zorunludur." }, 400);
    if (body.teacherId) {
      const teacher = await env.DB.prepare(
        "SELECT id FROM teachers WHERE id=? AND status='active'",
      )
        .bind(body.teacherId)
        .first();
      if (!teacher) return json({ error: "Aktif öğretmen bulunamadı." }, 400);
    }
    try {
      const result = await env.DB.prepare(
        "UPDATE classes SET name=?,term=?,teacher_id=?,description=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
      )
        .bind(
          body.name.trim(),
          body.term.trim(),
          body.teacherId || null,
          body.description || null,
          body.status || "active",
          classMatch[1],
        )
        .run();
      if (!result.meta.changes) return json({ error: "Sınıf bulunamadı" }, 404);
      await audit(request, env, admin.sub, "UPDATE", "class", classMatch[1], {
        name: body.name,
        term: body.term,
        status: body.status,
      });
      return json({ ok: true });
    } catch {
      return json(
        { error: "Aynı dönemde bu sınıf adı zaten kullanılıyor olabilir." },
        409,
      );
    }
  }

  const classStudentsMatch = path.match(/^\/api\/classes\/([^/]+)\/students$/);
  if (classStudentsMatch && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    if (session.role === "teacher") {
      const allowed = await env.DB.prepare(
        "SELECT c.id FROM classes c JOIN teachers t ON t.id=c.teacher_id WHERE c.id=? AND t.user_id=?",
      )
        .bind(classStudentsMatch[1], session.sub)
        .first();
      if (!allowed) return json({ error: "Yetkisiz" }, 403);
    }
    const rows = await env.DB.prepare(
      `SELECT s.id,s.student_no,s.status,u.full_name,u.email,s.phone,cs.assigned_at
      FROM class_students cs JOIN students s ON s.id=cs.student_id JOIN users u ON u.id=s.user_id
      WHERE cs.class_id=? ORDER BY u.full_name`,
    )
      .bind(classStudentsMatch[1])
      .all();
    return json(rows.results);
  }

  if (classStudentsMatch && request.method === "POST") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    const body = await data(request);
    if (!body.studentId) return json({ error: "Öğrenci zorunludur." }, 400);
    const classRow = await env.DB.prepare(
      "SELECT id,term FROM classes WHERE id=?",
    )
      .bind(classStudentsMatch[1])
      .first<any>();
    const student = await env.DB.prepare(
      "SELECT id FROM students WHERE id=? AND status='active'",
    )
      .bind(body.studentId)
      .first();
    if (!classRow || !student)
      return json({ error: "Sınıf veya aktif öğrenci bulunamadı." }, 404);
    const existing = await env.DB.prepare(
      `SELECT c.name FROM class_students cs JOIN classes c ON c.id=cs.class_id
      WHERE cs.student_id=? AND c.term=? AND cs.class_id<>?`,
    )
      .bind(body.studentId, classRow.term, classStudentsMatch[1])
      .first<any>();
    if (existing)
      return json(
        { error: `Öğrenci bu dönemde ${existing.name} sınıfına atanmış.` },
        409,
      );
    await env.DB.prepare(
      "INSERT OR IGNORE INTO class_students(class_id,student_id,assigned_by) VALUES(?,?,?)",
    )
      .bind(classStudentsMatch[1], body.studentId, admin.sub)
      .run();
    await audit(
      request,
      env,
      admin.sub,
      "ASSIGN",
      "class_student",
      classStudentsMatch[1],
      { studentId: body.studentId },
    );
    return json({ ok: true }, 201);
  }

  const removeStudentMatch = path.match(
    /^\/api\/classes\/([^/]+)\/students\/([^/]+)$/,
  );
  if (removeStudentMatch && request.method === "DELETE") {
    const admin = await auth(request, env, ["admin"]);
    if (!admin) return json({ error: "Yetkisiz" }, 403);
    await env.DB.prepare(
      "DELETE FROM class_students WHERE class_id=? AND student_id=?",
    )
      .bind(removeStudentMatch[1], removeStudentMatch[2])
      .run();
    await audit(
      request,
      env,
      admin.sub,
      "REMOVE",
      "class_student",
      removeStudentMatch[1],
      { studentId: removeStudentMatch[2] },
    );
    return json({ ok: true });
  }


  const attendanceMatch = path.match(/^\/api\/classes\/([^/]+)\/attendance$/);
  if (attendanceMatch && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const classId = attendanceMatch[1];
    const attendanceDate = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
    if (session.role === "teacher") {
      const allowed = await env.DB.prepare("SELECT c.id FROM classes c JOIN teachers t ON t.id=c.teacher_id WHERE c.id=? AND t.user_id=?").bind(classId, session.sub).first();
      if (!allowed) return json({ error: "Yetkisiz" }, 403);
    }
    const classRow = await env.DB.prepare("SELECT id,name,term FROM classes WHERE id=?").bind(classId).first<any>();
    if (!classRow) return json({ error: "Sınıf bulunamadı" }, 404);
    const rows = await env.DB.prepare(
      "SELECT s.id student_id,s.student_no,u.full_name,a.id attendance_id,a.status,a.note FROM class_students cs JOIN students s ON s.id=cs.student_id JOIN users u ON u.id=s.user_id LEFT JOIN lesson_attendance a ON a.class_id=cs.class_id AND a.student_id=cs.student_id AND a.attendance_date=? WHERE cs.class_id=? ORDER BY u.full_name"
    ).bind(attendanceDate, classId).all();
    return json({ class: classRow, date: attendanceDate, students: rows.results });
  }

  if (attendanceMatch && request.method === "POST") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const classId = attendanceMatch[1];
    if (session.role === "teacher") {
      const allowed = await env.DB.prepare("SELECT c.id FROM classes c JOIN teachers t ON t.id=c.teacher_id WHERE c.id=? AND t.user_id=?").bind(classId, session.sub).first();
      if (!allowed) return json({ error: "Yetkisiz" }, 403);
    }
    const body = await data(request);
    const attendanceDate = body.date;
    const records = Array.isArray(body.records) ? body.records : [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate || "")) return json({ error: "Geçerli yoklama tarihi zorunludur." }, 400);
    if (!records.length) return json({ error: "Kaydedilecek öğrenci bulunamadı." }, 400);
    const allowedStatuses = new Set(["present", "absent", "late", "excused", "leave"]);
    const members = await env.DB.prepare("SELECT student_id FROM class_students WHERE class_id=?").bind(classId).all<any>();
    const memberIds = new Set(members.results.map((x:any) => x.student_id));
    const statements = [];
    for (const item of records) {
      if (!memberIds.has(item.studentId) || !allowedStatuses.has(item.status)) return json({ error: "Geçersiz öğrenci veya yoklama durumu." }, 400);
      statements.push(env.DB.prepare(
        "INSERT INTO lesson_attendance(id,class_id,student_id,attendance_date,status,recorded_by,note) VALUES(?,?,?,?,?,?,?) ON CONFLICT(class_id,student_id,attendance_date) DO UPDATE SET status=excluded.status,recorded_by=excluded.recorded_by,note=excluded.note"
      ).bind(id(), classId, item.studentId, attendanceDate, item.status, session.sub, item.note || null));
    }
    await env.DB.batch(statements);
    await audit(request, env, session.sub, "UPSERT", "class_attendance", classId, { date: attendanceDate, count: records.length });
    return json({ ok: true, count: records.length });
  }

  const studentAttendanceMatch = path.match(/^\/api\/students\/([^/]+)\/attendance$/);
  if (studentAttendanceMatch && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher", "student"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const studentId = studentAttendanceMatch[1];
    if (session.role === "teacher") {
      const allowed = await env.DB.prepare("SELECT s.id FROM students s JOIN class_students cs ON cs.student_id=s.id JOIN classes c ON c.id=cs.class_id JOIN teachers t ON t.id=c.teacher_id WHERE s.id=? AND t.user_id=?").bind(studentId,session.sub).first();
      if(!allowed) return json({error:"Yetkisiz"},403);
    }
    if (session.role === "student") {
      const own = await env.DB.prepare("SELECT id FROM students WHERE id=? AND user_id=?").bind(studentId, session.sub).first();
      if (!own) return json({ error: "Yetkisiz" }, 403);
    }
    const rows = await env.DB.prepare("SELECT a.attendance_date,a.status,a.note,c.name class_name,c.term FROM lesson_attendance a JOIN classes c ON c.id=a.class_id WHERE a.student_id=? ORDER BY a.attendance_date DESC LIMIT 200").bind(studentId).all<any>();
    const counts:any = { present:0, absent:0, late:0, excused:0, leave:0 };
    for (const row of rows.results) if (row.status in counts) counts[row.status]++;
    const total = rows.results.length;
    const attended = counts.present + counts.late;
    return json({ total, counts, attendanceRate: total ? Math.round((attended / total) * 1000) / 10 : 0, records: rows.results });
  }


  const memorizationClassMatch = path.match(/^\/api\/classes\/([^/]+)\/memorization$/);
  if (memorizationClassMatch && request.method === "GET") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const classId = memorizationClassMatch[1];
    if (session.role === "teacher") {
      const allowed = await env.DB.prepare("SELECT c.id FROM classes c JOIN teachers t ON t.id=c.teacher_id WHERE c.id=? AND t.user_id=?").bind(classId,session.sub).first();
      if (!allowed) return json({ error: "Yetkisiz" },403);
    }
    const studentId=url.searchParams.get("studentId")||"";
    const date=url.searchParams.get("date")||"";
    let sql="SELECT m.*,u.full_name student_name,s.student_no,tu.full_name teacher_name FROM memorization_progress m JOIN students s ON s.id=m.student_id JOIN users u ON u.id=s.user_id LEFT JOIN teachers t ON t.id=m.teacher_id LEFT JOIN users tu ON tu.id=t.user_id WHERE m.class_id=?";
    const args:any[]=[classId];
    if(studentId){sql+=" AND m.student_id=?";args.push(studentId)}
    if(date){sql+=" AND m.entry_date=?";args.push(date)}
    sql+=" ORDER BY m.entry_date DESC,u.full_name,m.created_at DESC LIMIT 500";
    return json((await env.DB.prepare(sql).bind(...args).all()).results);
  }

  if (memorizationClassMatch && request.method === "POST") {
    const session = await auth(request, env, ["admin", "teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const classId=memorizationClassMatch[1], body=await data(request);
    if(session.role==="teacher"){
      const allowed=await env.DB.prepare("SELECT c.id FROM classes c JOIN teachers t ON t.id=c.teacher_id WHERE c.id=? AND t.user_id=?").bind(classId,session.sub).first();
      if(!allowed)return json({error:"Yetkisiz"},403);
    }
    if(!body.studentId || !/^\d{4}-\d{2}-\d{2}$/.test(body.date||"")) return json({error:"Öğrenci ve tarih zorunludur."},400);
    if(!["new","repeat"].includes(body.workType)) return json({error:"Çalışma türü geçersiz."},400);
    const member=await env.DB.prepare("SELECT student_id FROM class_students WHERE class_id=? AND student_id=?").bind(classId,body.studentId).first();
    if(!member)return json({error:"Öğrenci bu sınıfa kayıtlı değil."},400);
    const score=body.score===""||body.score==null?null:Number(body.score),juz=body.juz===""||body.juz==null?null:Number(body.juz),pageNo=body.pageNo===""||body.pageNo==null?null:Number(body.pageNo);
    if(score!==null&&(score<0||score>100))return json({error:"Puan 0-100 arasında olmalıdır."},400);
    if(juz!==null&&(juz<1||juz>30))return json({error:"Cüz 1-30 arasında olmalıdır."},400);
    let teacherId:any=null;if(session.role==="teacher"){const t=await env.DB.prepare("SELECT id FROM teachers WHERE user_id=?").bind(session.sub).first<any>();teacherId=t?.id||null}else if(body.teacherId)teacherId=body.teacherId;
    const recordId=id();await env.DB.prepare("INSERT INTO memorization_progress(id,class_id,student_id,teacher_id,entry_date,work_type,surah,juz,page_no,score,error_type,note,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(recordId,classId,body.studentId,teacherId,body.date,body.workType,body.surah||null,juz,pageNo,score,body.errorType||null,body.note||null,session.sub).run();
    await audit(request,env,session.sub,"CREATE","memorization_progress",recordId,{classId,studentId:body.studentId,date:body.date});return json({id:recordId},201);
  }

  const memorizationItemMatch=path.match(/^\/api\/memorization\/([^/]+)$/);
  if(memorizationItemMatch && request.method==="DELETE"){
    const session=await auth(request,env,["admin","teacher"]);if(!session)return json({error:"Yetkisiz"},403);
    const row=await env.DB.prepare("SELECT m.id,m.class_id,t.user_id teacher_user_id FROM memorization_progress m LEFT JOIN classes c ON c.id=m.class_id LEFT JOIN teachers t ON t.id=c.teacher_id WHERE m.id=?").bind(memorizationItemMatch[1]).first<any>();
    if(!row)return json({error:"Kayıt bulunamadı"},404);if(session.role==="teacher"&&row.teacher_user_id!==session.sub)return json({error:"Yetkisiz"},403);
    await env.DB.prepare("DELETE FROM memorization_progress WHERE id=?").bind(memorizationItemMatch[1]).run();await audit(request,env,session.sub,"DELETE","memorization_progress",memorizationItemMatch[1],{});return json({ok:true});
  }

  const studentMemMatch=path.match(/^\/api\/students\/([^/]+)\/memorization$/);
  if(studentMemMatch && request.method==="GET"){
    const session=await auth(request,env,["admin","teacher","student"]);if(!session)return json({error:"Yetkisiz"},403);const studentId=studentMemMatch[1];
    if(session.role==="student"){const own=await env.DB.prepare("SELECT id FROM students WHERE id=? AND user_id=?").bind(studentId,session.sub).first();if(!own)return json({error:"Yetkisiz"},403)}
    const rows=await env.DB.prepare("SELECT m.*,c.name class_name,u.full_name teacher_name FROM memorization_progress m JOIN classes c ON c.id=m.class_id LEFT JOIN teachers t ON t.id=m.teacher_id LEFT JOIN users u ON u.id=t.user_id WHERE m.student_id=? ORDER BY m.entry_date DESC,m.created_at DESC LIMIT 200").bind(studentId).all<any>();
    const scored=rows.results.filter((x:any)=>x.score!==null&&x.score!==undefined);const average=scored.length?Math.round((scored.reduce((a:number,x:any)=>a+Number(x.score),0)/scored.length)*10)/10:null;return json({total:rows.results.length,averageScore:average,records:rows.results});
  }


  /* Rol Bazlı Erişim v9 */
  if (path === "/api/student/me" && request.method === "GET") {
    const session = await auth(request, env, ["student"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const profile = await env.DB.prepare(
      "SELECT s.*,u.full_name,u.email FROM students s JOIN users u ON u.id=s.user_id WHERE s.user_id=?"
    ).bind(session.sub).first();
    return profile ? json(profile) : json({ error: "Öğrenci profili bulunamadı" }, 404);
  }

  if (path === "/api/teacher/me" && request.method === "GET") {
    const session = await auth(request, env, ["teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const profile = await env.DB.prepare(
      "SELECT t.*,u.full_name,u.email FROM teachers t JOIN users u ON u.id=t.user_id WHERE t.user_id=?"
    ).bind(session.sub).first();
    return profile ? json(profile) : json({ error: "Öğretmen profili bulunamadı" }, 404);
  }

  if (path === "/api/student/me/class" && request.method === "GET") {
    const session = await auth(request, env, ["student"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const row = await env.DB.prepare(
      "SELECT c.id,c.name,c.term,c.description,c.status,u.full_name teacher_name FROM students s LEFT JOIN class_students cs ON cs.student_id=s.id LEFT JOIN classes c ON c.id=cs.class_id LEFT JOIN teachers t ON t.id=c.teacher_id LEFT JOIN users u ON u.id=t.user_id WHERE s.user_id=? ORDER BY c.term DESC LIMIT 1"
    ).bind(session.sub).first();
    return row ? json(row) : json(null);
  }

  if (path === "/api/teacher/me/students" && request.method === "GET") {
    const session = await auth(request, env, ["teacher"]);
    if (!session) return json({ error: "Yetkisiz" }, 403);
    const rows = await env.DB.prepare(
      "SELECT DISTINCT s.id,s.student_no,s.status,u.full_name,u.email,s.phone,c.id class_id,c.name class_name,c.term FROM teachers t JOIN classes c ON c.teacher_id=t.id JOIN class_students cs ON cs.class_id=c.id JOIN students s ON s.id=cs.student_id JOIN users u ON u.id=s.user_id WHERE t.user_id=? ORDER BY u.full_name"
    ).bind(session.sub).all();
    return json(rows.results);
  }


  /* QR Giris Cikis v10 */
  if (path === "/api/student/me/qr" && request.method === "GET") {
    const session=await auth(request,env,["student"]);if(!session)return json({error:"Yetkisiz"},403);
    const student=await env.DB.prepare("SELECT id FROM students WHERE user_id=?").bind(session.sub).first<any>();
    if(!student)return json({error:"Öğrenci profili bulunamadı"},404);
    let row=await env.DB.prepare("SELECT token,created_at FROM student_qr_tokens WHERE student_id=? AND active=1").bind(student.id).first<any>();
    if(!row){const tokenValue="CAV:STUDENT:"+crypto.randomUUID().replaceAll("-","").toUpperCase();await env.DB.prepare("INSERT INTO student_qr_tokens(id,student_id,token,active) VALUES(?,?,?,1)").bind(id(),student.id,tokenValue).run();row={token:tokenValue,created_at:new Date().toISOString()}}
    return json(row);
  }

  const studentQrMatch=path.match(/^\/api\/students\/([^/]+)\/qr$/);
  if(studentQrMatch && request.method==="GET"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);
    const student=await env.DB.prepare("SELECT s.id,s.student_no,u.full_name FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?").bind(studentQrMatch[1]).first<any>();
    if(!student)return json({error:"Öğrenci bulunamadı"},404);
    let row=await env.DB.prepare("SELECT token,created_at FROM student_qr_tokens WHERE student_id=? AND active=1").bind(student.id).first<any>();
    if(!row){const tokenValue="CAV:STUDENT:"+crypto.randomUUID().replaceAll("-","").toUpperCase();await env.DB.prepare("INSERT INTO student_qr_tokens(id,student_id,token,active) VALUES(?,?,?,1)").bind(id(),student.id,tokenValue).run();row={token:tokenValue,created_at:new Date().toISOString()}}
    return json({...student,...row});
  }

  if(studentQrMatch && request.method==="POST"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);
    const student=await env.DB.prepare("SELECT id FROM students WHERE id=?").bind(studentQrMatch[1]).first();if(!student)return json({error:"Öğrenci bulunamadı"},404);
    await env.DB.prepare("UPDATE student_qr_tokens SET active=0,revoked_at=CURRENT_TIMESTAMP WHERE student_id=? AND active=1").bind(studentQrMatch[1]).run();
    const tokenValue="CAV:STUDENT:"+crypto.randomUUID().replaceAll("-","").toUpperCase();await env.DB.prepare("INSERT INTO student_qr_tokens(id,student_id,token,active) VALUES(?,?,?,1)").bind(id(),studentQrMatch[1],tokenValue).run();
    await audit(request,env,admin.sub,"ROTATE","student_qr",studentQrMatch[1],{});return json({token:tokenValue},201);
  }

  if(path==="/api/access/resolve" && request.method==="POST"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const body=await data(request);
    const row=await env.DB.prepare("SELECT s.id student_id,s.student_no,u.full_name,s.status FROM student_qr_tokens q JOIN students s ON s.id=q.student_id JOIN users u ON u.id=s.user_id WHERE q.token=? AND q.active=1").bind(body.token||"").first<any>();
    if(!row)return json({error:"QR kodu geçersiz veya pasif."},404);if(row.status!=="active")return json({error:"Öğrenci aktif değil."},409);
    const last=await env.DB.prepare("SELECT direction,occurred_at FROM access_events WHERE student_id=? ORDER BY occurred_at DESC LIMIT 1").bind(row.student_id).first<any>();return json({...row,last:last||null});
  }

  if(path==="/api/access/events" && request.method==="POST"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const body=await data(request);
    if(!["in","out"].includes(body.direction))return json({error:"Geçersiz giriş/çıkış yönü."},400);
    const qr=await env.DB.prepare("SELECT student_id FROM student_qr_tokens WHERE token=? AND active=1").bind(body.token||"").first<any>();if(!qr)return json({error:"QR kodu geçersiz veya pasif."},404);
    const eventId=body.id||id(),occurredAt=body.occurredAt||new Date().toISOString();
    const existing=await env.DB.prepare("SELECT id FROM access_events WHERE id=?").bind(eventId).first();if(existing)return json({ok:true,id:eventId,duplicate:true});
    await env.DB.prepare("INSERT INTO access_events(id,student_id,direction,method,terminal_id,occurred_at,offline,reason,processed_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(eventId,qr.student_id,body.direction,body.method||"personal_qr",body.terminalId||"web-terminal",occurredAt,body.offline?1:0,body.reason||null,session.sub).run();
    await audit(request,env,session.sub,"CREATE","access_event",eventId,{studentId:qr.student_id,direction:body.direction});return json({ok:true,id:eventId},201);
  }

  const studentAccessMatch=path.match(/^\/api\/students\/([^/]+)\/access$/);
  if(studentAccessMatch && request.method==="GET"){
    const session=await auth(request,env,["admin","security","student"]);if(!session)return json({error:"Yetkisiz"},403);const studentId=studentAccessMatch[1];
    if(session.role==="student"){const own=await env.DB.prepare("SELECT id FROM students WHERE id=? AND user_id=?").bind(studentId,session.sub).first();if(!own)return json({error:"Yetkisiz"},403)}
    const rows=await env.DB.prepare("SELECT id,direction,method,terminal_id,occurred_at,offline,reason FROM access_events WHERE student_id=? ORDER BY occurred_at DESC LIMIT 200").bind(studentId).all<any>();
    const lastIn=rows.results.find((x:any)=>x.direction==="in")||null,lastOut=rows.results.find((x:any)=>x.direction==="out")||null;return json({lastIn,lastOut,records:rows.results});
  }

  if(path==="/api/access/events" && request.method==="GET"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const date=url.searchParams.get("date")||"",q=(url.searchParams.get("q")||"").trim(),like="%"+q+"%";
    let sql="SELECT a.*,s.student_no,u.full_name FROM access_events a JOIN students s ON s.id=a.student_id JOIN users u ON u.id=s.user_id WHERE (u.full_name LIKE ? OR s.student_no LIKE ?)";const args:any[]=[like,like];if(date){sql+=" AND substr(a.occurred_at,1,10)=?";args.push(date)}sql+=" ORDER BY a.occurred_at DESC LIMIT 500";return json((await env.DB.prepare(sql).bind(...args).all()).results);
  }


  /* Offline Sync v11 */
  if(path==="/api/access/sync" && request.method==="POST"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);
    const body=await data(request),events=Array.isArray(body.events)?body.events.slice(0,500):[],results:any[]=[];
    for(const item of events){
      try{
        if(!item.id || !item.token || !["in","out"].includes(item.direction) || !item.occurredAt){results.push({id:item.id||null,ok:false,error:"Eksik veya geçersiz alan"});continue}
        const existing=await env.DB.prepare("SELECT id FROM access_events WHERE id=?").bind(item.id).first();if(existing){results.push({id:item.id,ok:true,duplicate:true});continue}
        const qr=await env.DB.prepare("SELECT student_id FROM student_qr_tokens WHERE token=? AND active=1").bind(item.token).first<any>();if(!qr){results.push({id:item.id,ok:false,error:"QR geçersiz veya pasif"});continue}
        await env.DB.prepare("INSERT INTO access_events(id,student_id,direction,method,terminal_id,occurred_at,offline,reason,processed_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(item.id,qr.student_id,item.direction,item.method||"personal_qr",item.terminalId||"offline-terminal",item.occurredAt,1,item.reason||null,session.sub).run();results.push({id:item.id,ok:true});
      }catch(err){results.push({id:item.id||null,ok:false,error:String(err)})}
    }
    return json({results});
  }


  /* Offline Directory v11.1 */
  if(path==="/api/access/directory" && request.method==="GET"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);
    const rows=await env.DB.prepare("SELECT q.token,s.id student_id,s.student_no,u.full_name,s.status,c.name class_name,c.term FROM student_qr_tokens q JOIN students s ON s.id=q.student_id JOIN users u ON u.id=s.user_id LEFT JOIN class_students cs ON cs.student_id=s.id LEFT JOIN classes c ON c.id=cs.class_id WHERE q.active=1 AND s.status='active' ORDER BY u.full_name").all<any>();
    return json({generatedAt:new Date().toISOString(),students:rows.results});
  }


  /* Raporlama v12 */
  if(path==="/api/reports/dashboard" && request.method==="GET"){
    const session=await auth(request,env,["admin"]);if(!session)return json({error:"Yetkisiz"},403);
    const date=url.searchParams.get("date")||new Date().toISOString().slice(0,10);
    const students=await env.DB.prepare("SELECT count(*) n FROM students WHERE status='active'").first<any>();
    const teachers=await env.DB.prepare("SELECT count(*) n FROM teachers WHERE status='active'").first<any>();
    const classes=await env.DB.prepare("SELECT count(*) n FROM classes WHERE status='active'").first<any>();
    const attendance=await env.DB.prepare("SELECT status,count(*) n FROM lesson_attendance WHERE attendance_date=? GROUP BY status").bind(date).all<any>();
    const access=await env.DB.prepare("SELECT direction,count(*) n FROM access_events WHERE substr(occurred_at,1,10)=? GROUP BY direction").bind(date).all<any>();
    return json({date,students:students?.n||0,teachers:teachers?.n||0,classes:classes?.n||0,attendance:attendance.results,access:access.results});
  }
  if(path==="/api/reports/students" && request.method==="GET"){
    const session=await auth(request,env,["admin"]);if(!session)return json({error:"Yetkisiz"},403);
    const rows=await env.DB.prepare("SELECT s.student_no,u.full_name,u.email,s.phone,s.guardian_name,s.guardian_phone,s.status,c.name class_name,c.term FROM students s JOIN users u ON u.id=s.user_id LEFT JOIN class_students cs ON cs.student_id=s.id LEFT JOIN classes c ON c.id=cs.class_id ORDER BY u.full_name").all<any>();return json(rows.results);
  }
  if(path==="/api/reports/attendance" && request.method==="GET"){
    const session=await auth(request,env,["admin"]);if(!session)return json({error:"Yetkisiz"},403);const from=url.searchParams.get("from")||"0000-01-01",to=url.searchParams.get("to")||"9999-12-31";
    const rows=await env.DB.prepare("SELECT a.attendance_date,c.name class_name,c.term,s.student_no,u.full_name,a.status,a.note FROM lesson_attendance a JOIN classes c ON c.id=a.class_id JOIN students s ON s.id=a.student_id JOIN users u ON u.id=s.user_id WHERE a.attendance_date BETWEEN ? AND ? ORDER BY a.attendance_date DESC,u.full_name").bind(from,to).all<any>();return json(rows.results);
  }
  if(path==="/api/reports/access" && request.method==="GET"){
    const session=await auth(request,env,["admin"]);if(!session)return json({error:"Yetkisiz"},403);const from=url.searchParams.get("from")||"0000-01-01",to=url.searchParams.get("to")||"9999-12-31";
    const rows=await env.DB.prepare("SELECT a.occurred_at,s.student_no,u.full_name,a.direction,a.method,a.offline,a.terminal_id,a.reason FROM access_events a JOIN students s ON s.id=a.student_id JOIN users u ON u.id=s.user_id WHERE substr(a.occurred_at,1,10) BETWEEN ? AND ? ORDER BY a.occurred_at DESC").bind(from,to).all<any>();return json(rows.results);
  }


  /* Guvenlik Terminali v13 */
  if(path==="/api/security-users" && request.method==="GET"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);
    const rows=await env.DB.prepare("SELECT u.id,u.full_name,u.email,u.active,u.created_at FROM users u JOIN roles r ON r.id=u.role_id WHERE r.code='security' ORDER BY u.full_name").all();
    return json(rows.results);
  }

  if(path==="/api/security-users" && request.method==="POST"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);
    const body=await data(request);
    if(!body.fullName?.trim()||!body.email?.includes("@"))return json({error:"Ad soyad ve geçerli e-posta zorunludur."},400);
    const userId=id(),password=await pwd("12345678");
    try{
      await env.DB.prepare("INSERT INTO users(id,email,full_name,password_hash,password_salt,role_id,active,must_change_password) SELECT ?,?,?,?,?,id,1,1 FROM roles WHERE code='security'").bind(userId,body.email.trim().toLowerCase(),body.fullName.trim(),password.hash,password.salt).run();
      await audit(request,env,admin.sub,"CREATE","security_user",userId,{email:body.email});return json({id:userId},201);
    }catch{return json({error:"E-posta kullanımda olabilir."},409)}
  }

  const securityUserMatch=path.match(/^\/api\/security-users\/([^/]+)$/);
  if(securityUserMatch && request.method==="PUT"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);const body=await data(request);
    const old=await env.DB.prepare("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? AND r.code='security'").bind(securityUserMatch[1]).first();if(!old)return json({error:"Güvenlik kullanıcısı bulunamadı."},404);
    const statements=[env.DB.prepare("UPDATE users SET full_name=?,email=?,active=? WHERE id=?").bind(body.fullName.trim(),body.email.trim().toLowerCase(),body.active?1:0,securityUserMatch[1])];
    if(body.password){if(body.password.length<8)return json({error:"Parola en az 8 karakter olmalıdır."},400);const password=await pwd(body.password);statements.push(env.DB.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id=?").bind(password.hash,password.salt,securityUserMatch[1]))}
    try{await env.DB.batch(statements);await audit(request,env,admin.sub,"UPDATE","security_user",securityUserMatch[1],{active:body.active});return json({ok:true})}catch{return json({error:"E-posta kullanımda olabilir."},409)}
  }

  if(path==="/api/access/auto" && request.method==="POST"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const body=await data(request);
    if(!["in","out"].includes(body.direction))return json({error:"Terminal modu geçersiz."},400);
    const qr=await env.DB.prepare("SELECT q.student_id,s.student_no,u.full_name,s.status FROM student_qr_tokens q JOIN students s ON s.id=q.student_id JOIN users u ON u.id=s.user_id WHERE q.token=? AND q.active=1").bind(body.token||"").first<any>();
    if(!qr)return json({error:"QR kodu geçersiz veya pasif."},404);if(qr.status!=="active")return json({error:"Öğrenci aktif değil."},409);
    const last=await env.DB.prepare("SELECT direction,occurred_at FROM access_events WHERE student_id=? ORDER BY occurred_at DESC LIMIT 1").bind(qr.student_id).first<any>();
    if(last&&last.direction===body.direction&&Date.now()-new Date(last.occurred_at).getTime()<10000)return json({ok:true,ignored:true,student:qr,last});
    const eventId=body.id||id(),occurredAt=body.occurredAt||new Date().toISOString();
    await env.DB.prepare("INSERT OR IGNORE INTO access_events(id,student_id,direction,method,terminal_id,occurred_at,offline,reason,processed_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(eventId,qr.student_id,body.direction,"personal_qr",body.terminalId||"security-terminal",occurredAt,body.offline?1:0,null,session.sub).run();
    await audit(request,env,session.sub,"CREATE","access_event",eventId,{studentId:qr.student_id,direction:body.direction,automatic:true});return json({ok:true,id:eventId,student:qr},201);
  }


  /* Guvenlik Manuel Giris v13.4 */
  if(path==="/api/access/students" && request.method==="GET"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const q=(url.searchParams.get("q")||"").trim();if(q.length<2)return json([]);const like="%"+q+"%";
    const rows=await env.DB.prepare("SELECT s.id,s.student_no,s.status,u.full_name,c.name class_name,c.term FROM students s JOIN users u ON u.id=s.user_id LEFT JOIN class_students cs ON cs.student_id=s.id LEFT JOIN classes c ON c.id=cs.class_id WHERE u.full_name LIKE ? OR s.student_no LIKE ? ORDER BY u.full_name LIMIT 30").bind(like,like).all();return json(rows.results);
  }
  if(path==="/api/access/manual" && request.method==="POST"){
    const session=await auth(request,env,["admin","security"]);if(!session)return json({error:"Yetkisiz"},403);const body=await data(request);if(!["in","out"].includes(body.direction))return json({error:"Terminal modu geçersiz."},400);
    const student=await env.DB.prepare("SELECT s.id student_id,s.student_no,s.status,u.full_name FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?").bind(body.studentId||"").first<any>();if(!student)return json({error:"Öğrenci bulunamadı."},404);if(student.status!=="active")return json({error:"Öğrenci aktif değil."},409);
    const last=await env.DB.prepare("SELECT direction,occurred_at FROM access_events WHERE student_id=? ORDER BY occurred_at DESC LIMIT 1").bind(student.student_id).first<any>();if(last&&last.direction===body.direction&&Date.now()-new Date(last.occurred_at).getTime()<10000)return json({ok:true,ignored:true,student,last});
    const eventId=id(),occurredAt=body.occurredAt||new Date().toISOString();await env.DB.prepare("INSERT INTO access_events(id,student_id,direction,method,terminal_id,occurred_at,offline,reason,processed_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(eventId,student.student_id,body.direction,"manual",body.terminalId||"security-terminal-manual",occurredAt,0,body.reason||"Güvenlik görevlisi manuel kayıt",session.sub).run();await audit(request,env,session.sub,"CREATE","access_event",eventId,{studentId:student.student_id,direction:body.direction,manual:true});return json({ok:true,id:eventId,student},201);
  }


  /* Operasyon Dashboard v14 */
  if(path==="/api/dashboard/today" && request.method==="GET"){
    const session=await auth(request,env,["admin"]);if(!session)return json({error:"Yetkisiz"},403);
    const date=url.searchParams.get("date")||new Date().toISOString().slice(0,10);
    const activeStudents=await env.DB.prepare("SELECT count(*) n FROM students WHERE status='active'").first<any>();
    const entries=await env.DB.prepare("SELECT count(DISTINCT student_id) n FROM access_events WHERE direction='in' AND substr(occurred_at,1,10)=?").bind(date).first<any>();
    const exits=await env.DB.prepare("SELECT count(*) n FROM access_events WHERE direction='out' AND substr(occurred_at,1,10)=?").bind(date).first<any>();
    const inside=await env.DB.prepare("SELECT count(*) n FROM (SELECT a.student_id,a.direction FROM access_events a JOIN (SELECT student_id,max(occurred_at) mx FROM access_events WHERE substr(occurred_at,1,10)=? GROUP BY student_id) z ON z.student_id=a.student_id AND z.mx=a.occurred_at WHERE a.direction='in')").bind(date).first<any>();
    const classes=await env.DB.prepare("SELECT count(*) n FROM classes WHERE status='active'").first<any>();
    const attendanceClasses=await env.DB.prepare("SELECT count(DISTINCT class_id) n FROM lesson_attendance WHERE attendance_date=?").bind(date).first<any>();
    const recent=await env.DB.prepare("SELECT a.occurred_at,a.direction,a.method,a.offline,s.student_no,u.full_name FROM access_events a JOIN students s ON s.id=a.student_id JOIN users u ON u.id=s.user_id WHERE substr(a.occurred_at,1,10)=? ORDER BY a.occurred_at DESC LIMIT 15").bind(date).all<any>();
    const absent=await env.DB.prepare("SELECT s.student_no,u.full_name,c.name class_name FROM students s JOIN users u ON u.id=s.user_id LEFT JOIN class_students cs ON cs.student_id=s.id LEFT JOIN classes c ON c.id=cs.class_id WHERE s.status='active' AND NOT EXISTS(SELECT 1 FROM access_events a WHERE a.student_id=s.id AND a.direction='in' AND substr(a.occurred_at,1,10)=?) ORDER BY u.full_name LIMIT 100").bind(date).all<any>();
    return json({date,activeStudents:activeStudents?.n||0,arrived:entries?.n||0,inside:inside?.n||0,exits:exits?.n||0,notArrived:Math.max(0,(activeStudents?.n||0)-(entries?.n||0)),classes:classes?.n||0,attendanceClasses:attendanceClasses?.n||0,recent:recent.results,notArrivedStudents:absent.results});
  }


  /* Vakif Basvuru Yonetimi v15.1 */
  const publicApplicationMatch = path.match(/^\/api\/public\/applications\/([^/]+)$/);
  if (publicApplicationMatch && request.method === "PUT") {
    const admin = await auth(request, env, ["admin"]); if (!admin) return json({ error: "Yetkisiz" }, 403);
    const b = await data(request); const allowed = ["new","contacted","registered","closed"];
    if (!allowed.includes(b.status)) return json({ error: "Başvuru durumu geçersiz." }, 400);
    const result = await env.DB.prepare("UPDATE public_applications SET status=? WHERE id=?").bind(b.status,publicApplicationMatch[1]).run();
    if (!result.meta.changes) return json({ error: "Başvuru bulunamadı." }, 404);
    await audit(request,env,admin.sub,"UPDATE","public_application",publicApplicationMatch[1],{status:b.status});
    return json({ok:true});
  }


  /* Ilk Giris Parola v15.3 */
  if(path==="/api/change-initial-password" && request.method==="POST"){
    const session=await auth(request,env);if(!session)return json({error:"Oturum gerekli"},401);const b=await data(request);
    if(!b.currentPassword||!b.newPassword||b.newPassword.length<8)return json({error:"Mevcut parola ve en az 8 karakter yeni parola zorunludur."},400);
    if(b.newPassword==="12345678")return json({error:"Standart parola tekrar kullanılamaz."},400);
    const u=await env.DB.prepare("SELECT password_hash,password_salt FROM users WHERE id=?").bind(session.sub).first<any>();if(!u)return json({error:"Kullanıcı bulunamadı."},404);
    const current=await pwd(b.currentPassword,unb64(u.password_salt));if(current.hash!==u.password_hash)return json({error:"Mevcut parola hatalı."},401);
    const next=await pwd(b.newPassword);await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=?,must_change_password=0 WHERE id=?").bind(next.hash,next.salt,session.sub).run();
    await audit(request,env,session.sub,"UPDATE","password",session.sub,{initialChange:true});return json({ok:true});
  }
  const convertApplicationMatch=path.match(/^\/api\/public\/applications\/([^/]+)\/convert$/);
  if(convertApplicationMatch&&request.method==="POST"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);const b=await data(request);
    if(!b.studentNo?.trim())return json({error:"Öğrenci numarası zorunludur."},400);
    const app=await env.DB.prepare("SELECT * FROM public_applications WHERE id=?").bind(convertApplicationMatch[1]).first<any>();if(!app)return json({error:"Başvuru bulunamadı."},404);
    if(!app.email)return json({error:"Öğrenci hesabı için başvuruda e-posta bulunmalıdır."},400);
    const userId=id(),studentId=id(),password=await pwd("12345678");
    try{await env.DB.batch([
      env.DB.prepare("INSERT INTO users(id,email,full_name,password_hash,password_salt,role_id,active,must_change_password) SELECT ?,?,?,?,?,id,1,1 FROM roles WHERE code='student'").bind(userId,app.email.trim().toLowerCase(),app.full_name,password.hash,password.salt),
      env.DB.prepare("INSERT INTO students(id,user_id,student_no,phone,guardian_name,guardian_phone,notes,status) VALUES(?,?,?,?,?,?,?,?)").bind(studentId,userId,b.studentNo.trim(),app.phone,b.guardianName||null,b.guardianPhone||null,"Web başvurusundan oluşturuldu: "+app.program,"active"),
      env.DB.prepare("UPDATE public_applications SET status='registered' WHERE id=?").bind(convertApplicationMatch[1])
    ]);await audit(request,env,admin.sub,"CONVERT","public_application",convertApplicationMatch[1],{studentId});return json({id:studentId,initialPassword:"12345678"},201)}catch{return json({error:"E-posta veya öğrenci numarası kullanımda olabilir."},409)}
  }


  /* Hesap Yonetimi v15.4 */
  const accountResetMatch=path.match(/^\/api\/account-reset\/(student|teacher|security)\/([^/]+)$/);
  if(accountResetMatch && request.method==="POST"){
    const admin=await auth(request,env,["admin"]);if(!admin)return json({error:"Yetkisiz"},403);
    const kind=accountResetMatch[1],profileId=accountResetMatch[2];let userId:string|undefined;
    if(kind==="student"){const r=await env.DB.prepare("SELECT user_id FROM students WHERE id=?").bind(profileId).first<any>();userId=r?.user_id}
    if(kind==="teacher"){const r=await env.DB.prepare("SELECT user_id FROM teachers WHERE id=?").bind(profileId).first<any>();userId=r?.user_id}
    if(kind==="security"){const r=await env.DB.prepare("SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? AND r.code='security'").bind(profileId).first<any>();userId=r?.id}
    if(!userId)return json({error:"Kullanıcı bulunamadı."},404);
    const password=await pwd("12345678");await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=?,must_change_password=1 WHERE id=?").bind(password.hash,password.salt,userId).run();
    await audit(request,env,admin.sub,"RESET_PASSWORD",kind,userId,{temporary:true});return json({ok:true,initialPassword:"12345678"});
  }

  return json({ error: "Bulunamadı" }, 404);
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    return url.pathname.startsWith("/api/")
      ? api(request, env, url)
      : env.ASSETS.fetch(request);
  },
};
