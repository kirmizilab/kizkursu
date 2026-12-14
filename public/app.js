const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let token = localStorage.getItem("token") || sessionStorage.getItem("token");
let currentProfileId = null;
let currentTeacherId = null;
let currentClassId = null;

const labels = {
  active: "Aktif",
  passive: "Pasif",
  graduated: "Mezun",
  left: "Ayrıldı",
};

const attendanceLabels = {
  present: "Katıldı",
  absent: "Gelmedi",
  late: "Geç kaldı",
  excused: "Mazeretli",
  leave: "İzinli",
};

async function api(path, opt = {}) {
  opt.headers = {
    ...(opt.headers || {}),
    "content-type": "application/json",
    ...(token ? { authorization: "Bearer " + token } : {}),
  };

  const response = await fetch(path, opt);
  let result;

  try {
    result = await response.json();
  } catch {
    result = { error: "Sunucu yanıtı okunamadı" };
  }

  if (!response.ok) {
    throw Error(result.error || "İşlem başarısız");
  }

  return result;
}

function esc(value) {
  return String(value ?? "").replace(
    /[&<>"]/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
      })[character],
  );
}

function toast(message) {
  const element = $("#toast");
  if (!element) return;

  element.textContent = message;
  element.hidden = false;

  setTimeout(() => {
    element.hidden = true;
  }, 2500);
}

function fmtDate(value) {
  if (!value) return "-";

  const date = new Date(value.length === 10 ? value + "T00:00:00" : value);

  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("tr-TR").format(date);
}

function initials(name) {
  return (
    String(name || "Ö")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((item) => item[0])
      .join("")
      .toLocaleUpperCase("tr-TR") || "Ö"
  );
}

async function init() {
  if (!token) return;

  try {
    const me = await api("/api/me");

    $("#loginView").hidden = true;
    $("#shell").hidden = false;
    $("#userName").textContent = me.name;

    applyRoleUI(me.role);

    if (me.role === "student") {
      showView("studentHome");
      await loadStudentHome();
      await loadStudentQrCard();
      return;
    }

    if (me.role === "security") {
      showView("access");
      return;
    }

    if (me.role === "teacher") {
      showView("dashboard");
      await loadTeacherDashboard();
      await stats();
      return;
    }

    showView("dashboard");
    await stats();
  } catch (error) {
    console.error("INIT HATASI:", error);
    // API oturumu gerçekten geçersizse tokenı sil. UI hatasında tokenı koru.
    if (
      error &&
      /Oturum gerekli|E-posta veya parola hatalı/i.test(
        String(error.message || error),
      )
    ) {
      localStorage.removeItem("token");
      sessionStorage.removeItem("token");
      token = null;
      $("#shell").hidden = true;
      $("#loginView").hidden = false;
    } else {
      $("#loginView").hidden = true;
      $("#shell").hidden = false;
      toast(
        "Panel başlatılırken hata oluştu. Console ayrıntılarını kontrol edin.",
      );
    }
  }
}

async function stats() {
  try {
    const data = await api("/api/dashboard");

    $("#totalStat").textContent = data.total ?? 0;
    $("#activeStat").textContent = data.active ?? 0;
    $("#passiveStat").textContent = data.passive ?? 0;

    if ($("#teacherStat")) {
      $("#teacherStat").textContent = data.teachers ?? 0;
    }
  } catch (error) {
    toast(error.message);
  }
}

function showView(name) {
  $$(".view").forEach((view) => {
    view.hidden = true;
  });

  const selectedView = $("#" + name + "View");

  if (!selectedView) {
    toast("Sayfa bulunamadı.");
    return;
  }

  selectedView.hidden = false;

  $$(".nav").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === name);
  });

  const titles = {
    studentHome: "Panelim",
    teacherHome: "Öğretmen Paneli",
    dashboard: "Ana Sayfa",
    students: "Öğrenciler",
    teachers: "Öğretmenler",
    classes: "Sınıflar",
    attendance: "Yoklama",
    memorization: "Hafızlık Takibi",
    access: "Giriş / Çıkış",
    reports: "Raporlar",
  };

  $("#pageTitle").textContent = titles[name] || "Ana Sayfa";
  document.querySelector("aside")?.classList.remove("open");

  if (name === "students") {
    loadStudents();
  } else if (name === "teachers") {
    loadTeachers();
  } else if (name === "classes") {
    loadClasses();
  } else if (name === "attendance") {
    loadAttendanceClasses();
    $("#attendanceDate").value =
      $("#attendanceDate").value || new Date().toISOString().slice(0, 10);
    loadAttendance();
  } else if (name === "memorization") {
    loadMemClasses();
    loadMemRecords();
  } else if (name === "studentHome") {
    loadStudentHome();
  } else if (name === "teacherHome") {
    loadTeacherDashboard();
  } else if (name === "access") {
    $("#accessDate").value =
      $("#accessDate").value || new Date().toISOString().slice(0, 10);
    loadAccessEvents();
  } else {
    stats();
  }
}

$("#loginForm").onsubmit = async (event) => {
  event.preventDefault();
  $("#loginError").textContent = "";

  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(event.target))),
    });

    token = result.token;
    localStorage.setItem("token", token);
    location.reload();
  } catch (error) {
    $("#loginError").textContent = error.message;
  }
};

$$(".nav[data-view]").forEach((button) => {
  button.onclick = () => showView(button.dataset.view);
});

$("#logout").onclick = () => {
  localStorage.removeItem("token");
  location.reload();
};

$("#menu").onclick = () => {
  document.querySelector("aside")?.classList.toggle("open");
};

async function loadStudents() {
  const q = encodeURIComponent($("#search").value.trim());
  const status = $("#statusFilter").value;

  try {
    const rows = await api(`/api/students?q=${q}&status=${status}`);

    $("#empty").hidden = rows.length > 0;

    $("#studentRows").innerHTML = rows
      .map(
        (student) => `
          <tr>
            <td class="person">
              <b>${esc(student.full_name)}</b>
              <small>${esc(student.email)}</small>
            </td>
            <td>${esc(student.student_no)}</td>
            <td>${esc(student.phone || "-")}</td>
            <td>
              ${esc(student.guardian_name || "-")}
              <small>${esc(student.guardian_phone || "")}</small>
            </td>
            <td>
              <span class="badge ${esc(student.status)}">
                ${esc(labels[student.status] || student.status)}
              </span>
            </td>
            <td>
              <div class="row-actions">
                <button type="button" class="profile-open" data-id="${esc(student.id)}">Profili Aç</button>
                <button type="button" class="edit" data-id="${esc(student.id)}">Düzenle</button>
              </div>
            </td>
          </tr>
        `,
      )
      .join("");

    $$(".profile-open").forEach((button) => {
      button.onclick = () => openProfile(button.dataset.id);
    });

    $$(".edit").forEach((button) => {
      button.onclick = () => editStudent(button.dataset.id);
    });
  } catch (error) {
    toast(error.message);
  }
}

function openNew() {
  const form = $("#studentForm");

  form.reset();
  form.id.value = "";
  form.status.value = "active";
  form.password.required = true;

  $("#dialogTitle").textContent = "Yeni öğrenci";
  $("#formError").textContent = "";
  $("#studentDialog").showModal();
}

async function editStudent(id) {
  try {
    const student = await api("/api/students/" + id);
    const form = $("#studentForm");

    form.reset();

    const map = {
      fullName: "full_name",
      studentNo: "student_no",
      birthDate: "birth_date",
      guardianName: "guardian_name",
      guardianPhone: "guardian_phone",
    };

    for (const field of [
      "id",
      "fullName",
      "studentNo",
      "email",
      "birthDate",
      "phone",
      "guardianName",
      "guardianPhone",
      "address",
      "notes",
      "status",
    ]) {
      form[field].value = student[map[field] || field] || "";
    }

    form.password.required = false;
    $("#dialogTitle").textContent = "Öğrenciyi düzenle";
    $("#formError").textContent = "";
    $("#studentDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

$("#newStudent").onclick = openNew;
$("#closeDialog").onclick = $("#cancelDialog").onclick = () => {
  $("#studentDialog").close();
};

let studentTimer;
$("#search").oninput = () => {
  clearTimeout(studentTimer);
  studentTimer = setTimeout(loadStudents, 300);
};
$("#statusFilter").onchange = loadStudents;

$("#studentForm").onsubmit = async (event) => {
  event.preventDefault();

  const body = Object.fromEntries(new FormData(event.target));
  $("#formError").textContent = "";

  try {
    const editing = Boolean(body.id);

    if (!body.password) {
      delete body.password;
    }

    await api("/api/students" + (editing ? "/" + body.id : ""), {
      method: editing ? "PUT" : "POST",
      body: JSON.stringify(body),
    });

    $("#studentDialog").close();
    toast(editing ? "Öğrenci güncellendi." : "Öğrenci oluşturuldu.");

    await Promise.all([loadStudents(), stats()]);
  } catch (error) {
    $("#formError").textContent = error.message;
  }
};

async function openProfile(id) {
  try {
    const student = await api("/api/students/" + id);
    currentProfileId = id;

    $("#profileAvatar").textContent = initials(student.full_name);
    $("#profileName").textContent = student.full_name || "-";
    $("#profileNo").textContent = student.student_no || "-";
    $("#profileEmail").textContent = student.email || "-";

    const badge = $("#profileStatus");
    badge.textContent = labels[student.status] || student.status;
    badge.className = "badge " + student.status;

    $("#profileBirth").textContent = fmtDate(student.birth_date);
    $("#profilePhone").textContent = student.phone || "-";
    $("#profileCreated").textContent = fmtDate(student.created_at);
    $("#profileStatusText").textContent =
      labels[student.status] || student.status;
    $("#profileGuardian").textContent = student.guardian_name || "-";
    $("#profileGuardianPhone").textContent = student.guardian_phone || "-";
    $("#profileAddress").textContent = student.address || "-";
    $("#profileNotes").textContent = student.notes || "Kayıtlı not bulunmuyor.";

    showProfileTab("summary");
    $("#profileDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

function showProfileTab(name) {
  $$(".profile-pane").forEach((pane) => {
    pane.hidden = pane.id !== "profile-" + name;
  });

  $$(".profile-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === name);
  });

  if (currentProfileId && name === "attendance") {
    loadProfileAttendance(currentProfileId);
  }

  if (currentProfileId && name === "memorization") {
    loadProfileMemorization(currentProfileId);
  }
  if (currentProfileId && name === "access") {
    loadProfileAccess(currentProfileId);
  }
}

$$(".profile-tab").forEach((button) => {
  button.onclick = () => showProfileTab(button.dataset.tab);
});

$("#closeProfile").onclick = $("#closeProfileBottom").onclick = () => {
  $("#profileDialog").close();
};

$("#editFromProfile").onclick = () => {
  const id = currentProfileId;
  $("#profileDialog").close();
  if (id) editStudent(id);
};

async function loadTeachers() {
  const q = encodeURIComponent($("#teacherSearch").value.trim());
  const status = $("#teacherStatusFilter").value;

  try {
    const rows = await api(`/api/teachers?q=${q}&status=${status}`);
    $("#teacherEmpty").hidden = rows.length > 0;

    $("#teacherRows").innerHTML = rows
      .map(
        (teacher) => `
          <tr>
            <td class="person">
              <b>${esc(teacher.full_name)}</b>
              <small>${esc(teacher.email)}</small>
            </td>
            <td>${esc(teacher.branch || "-")}</td>
            <td>${esc(teacher.phone || "-")}</td>
            <td>
              <span class="badge ${esc(teacher.status)}">
                ${esc(labels[teacher.status] || teacher.status)}
              </span>
            </td>
            <td>
              <div class="row-actions">
                <button type="button" class="teacher-profile-open" data-id="${esc(teacher.id)}">Profili Aç</button>
                <button type="button" class="teacher-edit" data-id="${esc(teacher.id)}">Düzenle</button>
              </div>
            </td>
          </tr>
        `,
      )
      .join("");

    $$(".teacher-profile-open").forEach((button) => {
      button.onclick = () => openTeacherProfile(button.dataset.id);
    });

    $$(".teacher-edit").forEach((button) => {
      button.onclick = () => editTeacher(button.dataset.id);
    });
  } catch (error) {
    toast(error.message);
  }
}

function openNewTeacher() {
  const form = $("#teacherForm");
  form.reset();
  form.id.value = "";
  form.status.value = "active";
  form.password.required = true;
  $("#teacherDialogTitle").textContent = "Yeni öğretmen";
  $("#teacherFormError").textContent = "";
  $("#teacherDialog").showModal();
}

async function editTeacher(id) {
  try {
    const teacher = await api("/api/teachers/" + id);
    const form = $("#teacherForm");

    form.reset();
    form.id.value = teacher.id || "";
    form.fullName.value = teacher.full_name || "";
    form.email.value = teacher.email || "";
    form.phone.value = teacher.phone || "";
    form.branch.value = teacher.branch || "";
    form.notes.value = teacher.notes || "";
    form.status.value = teacher.status || "active";
    form.password.required = false;

    $("#teacherDialogTitle").textContent = "Öğretmeni düzenle";
    $("#teacherFormError").textContent = "";
    $("#teacherDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

$("#newTeacher").onclick = openNewTeacher;
$("#closeTeacherDialog").onclick = $("#cancelTeacherDialog").onclick = () => {
  $("#teacherDialog").close();
};

let teacherTimer;
$("#teacherSearch").oninput = () => {
  clearTimeout(teacherTimer);
  teacherTimer = setTimeout(loadTeachers, 300);
};
$("#teacherStatusFilter").onchange = loadTeachers;

$("#teacherForm").onsubmit = async (event) => {
  event.preventDefault();

  const body = Object.fromEntries(new FormData(event.target));
  $("#teacherFormError").textContent = "";

  try {
    const editing = Boolean(body.id);

    if (!body.password) {
      delete body.password;
    }

    await api("/api/teachers" + (editing ? "/" + body.id : ""), {
      method: editing ? "PUT" : "POST",
      body: JSON.stringify(body),
    });

    $("#teacherDialog").close();
    toast(editing ? "Öğretmen güncellendi." : "Öğretmen oluşturuldu.");

    await Promise.all([loadTeachers(), stats()]);
  } catch (error) {
    $("#teacherFormError").textContent = error.message;
  }
};

async function openTeacherProfile(id) {
  try {
    const teacher = await api("/api/teachers/" + id);
    currentTeacherId = id;

    $("#teacherProfileAvatar").textContent = initials(teacher.full_name);
    $("#teacherProfileName").textContent = teacher.full_name || "-";
    $("#teacherProfileBranch").textContent = teacher.branch || "-";
    $("#teacherProfileEmail").textContent = teacher.email || "-";

    const badge = $("#teacherProfileStatus");
    badge.textContent = labels[teacher.status] || teacher.status;
    badge.className = "badge " + teacher.status;

    $("#teacherProfilePhone").textContent = teacher.phone || "-";
    $("#teacherProfileEmailDetail").textContent = teacher.email || "-";
    $("#teacherProfileCreated").textContent = fmtDate(teacher.created_at);
    $("#teacherProfileStatusText").textContent =
      labels[teacher.status] || teacher.status;
    $("#teacherProfileBranchDetail").textContent = teacher.branch || "-";
    $("#teacherProfileNotes").textContent =
      teacher.notes || "Kayıtlı not bulunmuyor.";

    $("#teacherProfileDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

$("#closeTeacherProfile").onclick = $("#closeTeacherProfileBottom").onclick =
  () => {
    $("#teacherProfileDialog").close();
  };

$("#editTeacherFromProfile").onclick = () => {
  const id = currentTeacherId;
  $("#teacherProfileDialog").close();
  if (id) editTeacher(id);
};

/* Sınıf Yönetimi v5 */
async function loadClasses() {
  const q = encodeURIComponent($("#classSearch").value.trim());
  const status = $("#classStatusFilter").value;

  try {
    const rows = await api(`/api/classes?q=${q}&status=${status}`);
    $("#classEmpty").hidden = rows.length > 0;

    $("#classRows").innerHTML = rows
      .map(
        (item) => `
          <tr>
            <td class="person"><b>${esc(item.name)}</b><small>${esc(item.description || "")}</small></td>
            <td>${esc(item.term)}</td>
            <td>${esc(item.teacher_name || "Atanmadı")}</td>
            <td>${esc(item.student_count ?? 0)}</td>
            <td><span class="badge ${esc(item.status)}">${esc(labels[item.status] || item.status)}</span></td>
            <td><div class="row-actions"><button type="button" class="class-open" data-id="${esc(item.id)}">Sınıfı Aç</button><button type="button" class="class-edit" data-id="${esc(item.id)}">Düzenle</button></div></td>
          </tr>
        `,
      )
      .join("");

    $$(".class-open").forEach((button) => {
      button.onclick = () => openClassProfile(button.dataset.id);
    });

    $$(".class-edit").forEach((button) => {
      button.onclick = () => editClass(button.dataset.id);
    });
  } catch (error) {
    toast(error.message);
  }
}

async function fillTeacherSelect(selected = "") {
  const rows = await api("/api/teachers?q=&status=active");
  const select = $("#classTeacherSelect");

  select.innerHTML =
    '<option value="">Öğretmen seçilmedi</option>' +
    rows
      .map(
        (teacher) =>
          `<option value="${esc(teacher.id)}">${esc(teacher.full_name)} · ${esc(teacher.branch)}</option>`,
      )
      .join("");

  select.value = selected || "";
}

async function openNewClass() {
  const form = $("#classForm");
  form.reset();
  form.id.value = "";
  form.status.value = "active";
  $("#classDialogTitle").textContent = "Yeni sınıf";
  $("#classFormError").textContent = "";
  await fillTeacherSelect();
  $("#classDialog").showModal();
}

async function editClass(id) {
  try {
    const item = await api("/api/classes/" + id);
    const form = $("#classForm");

    form.reset();
    form.id.value = item.id;
    form.name.value = item.name || "";
    form.term.value = item.term || "";
    form.description.value = item.description || "";
    form.status.value = item.status || "active";

    await fillTeacherSelect(item.teacher_id || "");

    $("#classDialogTitle").textContent = "Sınıfı düzenle";
    $("#classFormError").textContent = "";
    $("#classDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

async function openClassProfile(id) {
  try {
    const item = await api("/api/classes/" + id);
    currentClassId = id;

    $("#classProfileName").textContent = item.name || "-";
    $("#classProfileTerm").textContent = item.term || "-";
    $("#classProfileTeacher").textContent =
      item.teacher_name || "Öğretmen atanmadı";

    const badge = $("#classProfileStatus");
    badge.textContent = labels[item.status] || item.status;
    badge.className = "badge " + item.status;

    $("#classProfileTermDetail").textContent = item.term || "-";
    $("#classProfileTeacherDetail").textContent =
      item.teacher_name || "Atanmadı";
    $("#classProfileCount").textContent = item.student_count ?? 0;
    $("#classProfileDescription").textContent = item.description || "-";

    await Promise.all([loadClassStudents(id), fillAvailableStudents()]);
    $("#classProfileDialog").showModal();
  } catch (error) {
    toast(error.message);
  }
}

async function loadClassStudents(id) {
  const rows = await api(`/api/classes/${id}/students`);
  $("#classStudentCountText").textContent = `${rows.length} öğrenci`;

  $("#classStudentList").innerHTML = rows.length
    ? rows
        .map(
          (student) => `
            <div class="member-row">
              <div><b>${esc(student.full_name)}</b><small>${esc(student.student_no)} · ${esc(student.email)}</small></div>
              <button type="button" class="remove-member" data-id="${esc(student.id)}">Çıkar</button>
            </div>
          `,
        )
        .join("")
    : '<div class="empty">Sınıfa henüz öğrenci atanmadı.</div>';

  $$(".remove-member").forEach((button) => {
    button.onclick = () => removeClassStudent(button.dataset.id);
  });
}

async function fillAvailableStudents() {
  const rows = await api("/api/students?q=&status=active");
  const select = $("#classStudentSelect");

  select.innerHTML =
    '<option value="">Öğrenci seçin</option>' +
    rows
      .map(
        (student) =>
          `<option value="${esc(student.id)}">${esc(student.full_name)} · ${esc(student.student_no)}</option>`,
      )
      .join("");
}

async function removeClassStudent(studentId) {
  if (!currentClassId || !confirm("Öğrenci sınıftan çıkarılsın mı?")) return;

  try {
    await api(`/api/classes/${currentClassId}/students/${studentId}`, {
      method: "DELETE",
    });

    toast("Öğrenci sınıftan çıkarıldı.");
    await loadClassStudents(currentClassId);
  } catch (error) {
    toast(error.message);
  }
}

$("#newClass").onclick = openNewClass;
$("#closeClassDialog").onclick = $("#cancelClassDialog").onclick = () => {
  $("#classDialog").close();
};

let classTimer;
$("#classSearch").oninput = () => {
  clearTimeout(classTimer);
  classTimer = setTimeout(loadClasses, 300);
};
$("#classStatusFilter").onchange = loadClasses;

$("#classForm").onsubmit = async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  $("#classFormError").textContent = "";

  try {
    const editing = Boolean(body.id);

    await api("/api/classes" + (editing ? "/" + body.id : ""), {
      method: editing ? "PUT" : "POST",
      body: JSON.stringify(body),
    });

    $("#classDialog").close();
    toast(editing ? "Sınıf güncellendi." : "Sınıf oluşturuldu.");
    await loadClasses();
  } catch (error) {
    $("#classFormError").textContent = error.message;
  }
};

$("#assignStudent").onclick = async () => {
  const studentId = $("#classStudentSelect").value;
  $("#assignError").textContent = "";

  if (!studentId) {
    $("#assignError").textContent = "Öğrenci seçin.";
    return;
  }

  try {
    await api(`/api/classes/${currentClassId}/students`, {
      method: "POST",
      body: JSON.stringify({ studentId }),
    });

    toast("Öğrenci sınıfa eklendi.");
    await Promise.all([
      loadClassStudents(currentClassId),
      fillAvailableStudents(),
    ]);
  } catch (error) {
    $("#assignError").textContent = error.message;
  }
};

$("#closeClassProfile").onclick = $("#closeClassProfileBottom").onclick =
  () => {
    $("#classProfileDialog").close();
  };

$("#editClassFromProfile").onclick = () => {
  const id = currentClassId;
  $("#classProfileDialog").close();
  if (id) editClass(id);
};

/* Yoklama Yönetimi v6 */
async function loadAttendanceClasses() {
  try {
    const rows = await api("/api/classes?q=&status=active");
    const select = $("#attendanceClass");

    select.innerHTML =
      '<option value="">Sınıf seçin</option>' +
      rows
        .map(
          (item) =>
            `<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.term)}</option>`,
        )
        .join("");
  } catch (error) {
    toast(error.message);
  }
}

async function loadAttendance() {
  const classId = $("#attendanceClass").value;
  const date = $("#attendanceDate").value;

  if (!classId || !date) {
    $("#attendanceRows").innerHTML = "";
    $("#attendanceEmpty").hidden = false;
    return;
  }

  try {
    const data = await api(
      `/api/classes/${classId}/attendance?date=${encodeURIComponent(date)}`,
    );

    $("#attendanceEmpty").hidden = data.students.length > 0;
    $("#attendanceCount").textContent = `${data.students.length} öğrenci`;

    $("#attendanceRows").innerHTML = data.students
      .map(
        (student) => `
          <tr data-id="${esc(student.student_id)}">
            <td class="person"><b>${esc(student.full_name)}</b><small>${esc(student.student_no)}</small></td>
            <td>
              <select class="attendance-status">
                <option value="present" ${!student.status || student.status === "present" ? "selected" : ""}>Katıldı</option>
                <option value="absent" ${student.status === "absent" ? "selected" : ""}>Gelmedi</option>
                <option value="late" ${student.status === "late" ? "selected" : ""}>Geç kaldı</option>
                <option value="leave" ${student.status === "leave" ? "selected" : ""}>İzinli</option>
                <option value="excused" ${student.status === "excused" ? "selected" : ""}>Mazeretli</option>
              </select>
            </td>
            <td><input class="attendance-note" value="${esc(student.note || "")}" placeholder="İsteğe bağlı not"></td>
          </tr>
        `,
      )
      .join("");
  } catch (error) {
    toast(error.message);
  }
}

$("#attendanceClass").onchange = loadAttendance;
$("#attendanceDate").onchange = loadAttendance;

$("#saveAttendance").onclick = async () => {
  const classId = $("#attendanceClass").value;
  const date = $("#attendanceDate").value;

  if (!classId || !date) {
    toast("Sınıf ve tarih seçin.");
    return;
  }

  const records = [...document.querySelectorAll("#attendanceRows tr")].map(
    (row) => ({
      studentId: row.dataset.id,
      status: row.querySelector(".attendance-status").value,
      note: row.querySelector(".attendance-note").value.trim(),
    }),
  );

  if (!records.length) {
    toast("Kaydedilecek öğrenci bulunamadı.");
    return;
  }

  try {
    const result = await api(`/api/classes/${classId}/attendance`, {
      method: "POST",
      body: JSON.stringify({ date, records }),
    });

    toast(`${result.count} öğrencinin yoklaması kaydedildi.`);
    await loadAttendance();
  } catch (error) {
    toast(error.message);
  }
};

/* Hafızlık Takibi v7 */
async function loadMemClasses() {
  try {
    const rows = await api("/api/classes?q=&status=active");
    const select = $("#memClass");

    select.innerHTML =
      '<option value="">Sınıf seçin</option>' +
      rows
        .map(
          (item) =>
            `<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.term)}</option>`,
        )
        .join("");
  } catch (error) {
    toast(error.message);
  }
}

async function loadMemStudents() {
  const classId = $("#memClass").value;
  const select = $("#memStudent");

  select.innerHTML = '<option value="">Öğrenci seçin</option>';

  if (!classId) return;

  try {
    const rows = await api(`/api/classes/${classId}/students`);

    select.innerHTML += rows
      .map(
        (student) =>
          `<option value="${esc(student.id)}">${esc(student.full_name)} · ${esc(student.student_no)}</option>`,
      )
      .join("");

    await loadMemRecords();
  } catch (error) {
    toast(error.message);
  }
}

async function loadMemRecords() {
  const classId = $("#memClass").value;
  const studentId = $("#memStudent").value;

  if (!classId) {
    $("#memRows").innerHTML = "";
    $("#memEmpty").hidden = false;
    return;
  }

  try {
    const rows = await api(
      `/api/classes/${classId}/memorization${studentId ? "?studentId=" + encodeURIComponent(studentId) : ""}`,
    );

    $("#memEmpty").hidden = rows.length > 0;

    $("#memRows").innerHTML = rows
      .map(
        (item) => `
          <tr>
            <td>${esc(fmtDate(item.entry_date))}</td>
            <td class="person"><b>${esc(item.student_name)}</b><small>${esc(item.student_no)}</small></td>
            <td>${item.work_type === "new" ? "Yeni ezber" : "Tekrar"}</td>
            <td>${esc(item.surah || "-")}</td>
            <td>${esc(item.juz ?? "-")} / ${esc(item.page_no ?? "-")}</td>
            <td>${esc(item.score ?? "-")}</td>
            <td>${esc(item.note || "-")}</td>
            <td><button type="button" class="mem-delete" data-id="${esc(item.id)}">Sil</button></td>
          </tr>
        `,
      )
      .join("");

    $$(".mem-delete").forEach((button) => {
      button.onclick = () => deleteMem(button.dataset.id);
    });
  } catch (error) {
    toast(error.message);
  }
}

function openMemForm() {
  if (!$("#memClass").value || !$("#memStudent").value) {
    toast("Önce sınıf ve öğrenci seçin.");
    return;
  }

  const form = $("#memForm");
  form.reset();
  form.date.value = new Date().toISOString().slice(0, 10);
  form.studentId.value = $("#memStudent").value;
  $("#memFormError").textContent = "";
  $("#memDialog").showModal();
}

async function deleteMem(id) {
  if (!confirm("Hafızlık kaydı silinsin mi?")) return;

  try {
    await api("/api/memorization/" + id, { method: "DELETE" });
    toast("Kayıt silindi.");
    await loadMemRecords();
  } catch (error) {
    toast(error.message);
  }
}

$("#memClass").onchange = loadMemStudents;
$("#memStudent").onchange = loadMemRecords;
$("#newMemRecord").onclick = openMemForm;
$("#refreshMem").onclick = loadMemRecords;
$("#closeMemDialog").onclick = $("#cancelMemDialog").onclick = () => {
  $("#memDialog").close();
};

$("#memForm").onsubmit = async (event) => {
  event.preventDefault();

  const classId = $("#memClass").value;
  const body = Object.fromEntries(new FormData(event.target));
  $("#memFormError").textContent = "";

  try {
    await api(`/api/classes/${classId}/memorization`, {
      method: "POST",
      body: JSON.stringify(body),
    });

    $("#memDialog").close();
    toast("Hafızlık kaydı eklendi.");
    await loadMemRecords();
  } catch (error) {
    $("#memFormError").textContent = error.message;
  }
};

/* Öğrenci Profil Gerçek Veriler v8 */
async function loadProfileAttendance(studentId) {
  const root = $("#profile-attendance");
  root.innerHTML = '<div class="empty-module">Yükleniyor...</div>';

  try {
    const data = await api(`/api/students/${studentId}/attendance`);
    const counts = data.counts || {};
    const records = data.records || [];

    root.innerHTML = `
      <div class="profile-summary-cards">
        <article><span>Toplam</span><b>${esc(data.total ?? 0)}</b></article>
        <article><span>Katıldı</span><b>${esc(counts.present ?? 0)}</b></article>
        <article><span>Gelmedi</span><b>${esc(counts.absent ?? 0)}</b></article>
        <article><span>Geç kaldı</span><b>${esc(counts.late ?? 0)}</b></article>
        <article><span>Devam oranı</span><b>%${esc(data.attendanceRate ?? 0)}</b></article>
      </div>

      <div class="profile-table">
        <table>
          <thead>
            <tr><th>Tarih</th><th>Sınıf</th><th>Durum</th><th>Not</th></tr>
          </thead>
          <tbody>
            ${records
              .map(
                (item) => `
                  <tr>
                    <td>${esc(fmtDate(item.attendance_date))}</td>
                    <td>${esc(item.class_name || "-")}</td>
                    <td><span class="mini-status ${esc(item.status)}">${esc(attendanceLabels[item.status] || item.status)}</span></td>
                    <td>${esc(item.note || "-")}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
        ${records.length ? "" : '<div class="empty">Yoklama kaydı bulunmuyor.</div>'}
      </div>
    `;
  } catch (error) {
    root.innerHTML = `<div class="empty-module">${esc(error.message)}</div>`;
  }
}

async function loadProfileMemorization(studentId) {
  const root = $("#profile-memorization");
  root.innerHTML = '<div class="empty-module">Yükleniyor...</div>';

  try {
    const data = await api(`/api/students/${studentId}/memorization`);
    const records = data.records || [];
    const last = records[0];

    root.innerHTML = `
      <div class="profile-summary-cards">
        <article><span>Toplam çalışma</span><b>${esc(data.total ?? 0)}</b></article>
        <article><span>Ortalama puan</span><b>${data.averageScore == null ? "-" : esc(data.averageScore)}</b></article>
        <article><span>Son çalışma</span><b>${last ? esc(fmtDate(last.entry_date)) : "-"}</b></article>
        <article><span>Son sure</span><b>${last ? esc(last.surah || "-") : "-"}</b></article>
      </div>

      <div class="profile-table">
        <table>
          <thead>
            <tr><th>Tarih</th><th>Tür</th><th>Sure</th><th>Cüz</th><th>Sayfa</th><th>Puan</th><th>Öğretmen</th><th>Not</th></tr>
          </thead>
          <tbody>
            ${records
              .map(
                (item) => `
                  <tr>
                    <td>${esc(fmtDate(item.entry_date))}</td>
                    <td>${item.work_type === "new" ? "Yeni ezber" : "Tekrar"}</td>
                    <td>${esc(item.surah || "-")}</td>
                    <td>${esc(item.juz ?? "-")}</td>
                    <td>${esc(item.page_no ?? "-")}</td>
                    <td>${esc(item.score ?? "-")}</td>
                    <td>${esc(item.teacher_name || "-")}</td>
                    <td>${esc(item.note || "-")}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
        ${records.length ? "" : '<div class="empty">Hafızlık kaydı bulunmuyor.</div>'}
      </div>
    `;
  } catch (error) {
    root.innerHTML = `<div class="empty-module">${esc(error.message)}</div>`;
  }
}

/* Rol Bazlı Panel v9 */
let currentUserRole = null;
let ownStudentProfile = null;
let ownTeacherProfile = null;

function applyRoleUI(role) {
  currentUserRole = role;
  document.body.dataset.role = role;

  $$(".nav").forEach((item) => {
    const view = item.dataset.view;

    if (!view) return;

    const adminViews = [
      "dashboard",
      "students",
      "teachers",
      "classes",
      "attendance",
      "memorization",
      "access",
      "reports",
    ];

    const teacherViews = ["dashboard", "classes", "attendance", "memorization"];

    const studentViews = ["studentHome"];

    const securityViews = ["access"];

    let allowed = [];

    if (role === "admin") {
      allowed = adminViews;
    } else if (role === "teacher") {
      allowed = teacherViews;
    } else if (role === "student") {
      allowed = studentViews;
    } else if (role === "security") {
      allowed = ["access"];
    } else if (role === "security") {
      allowed = securityViews;
    }

    item.hidden = !allowed.includes(view);
  });

  const adminOnlyElements = [
    "#newStudent",
    "#newTeacher",
    "#newClass",
    "#assignStudent",
    "#editFromProfile",
    "#editTeacherFromProfile",
    "#editClassFromProfile",
  ];

  adminOnlyElements.forEach((selector) => {
    const element = $(selector);

    if (element) {
      element.hidden = role !== "admin";
    }
  });

  if (role === "teacher") {
    $$(".class-edit, .remove-member").forEach((element) => {
      element.hidden = true;
    });
  }
}

async function loadStudentHome() {
  try {
    ownStudentProfile = await api("/api/student/me");
    const classInfo = await api("/api/student/me/class");

    $("#studentHomeName").textContent = ownStudentProfile.full_name || "-";
    $("#studentHomeNo").textContent = ownStudentProfile.student_no || "-";
    $("#studentHomeEmail").textContent = ownStudentProfile.email || "-";
    $("#studentHomeClass").textContent = classInfo?.name
      ? `${classInfo.name} · ${classInfo.term}`
      : "Sınıf atanmamış";
    $("#studentHomeTeacher").textContent = classInfo?.teacher_name || "-";

    const [attendance, memorization] = await Promise.all([
      api(`/api/students/${ownStudentProfile.id}/attendance`),
      api(`/api/students/${ownStudentProfile.id}/memorization`),
    ]);

    $("#studentHomeAttendance").textContent =
      `%${attendance.attendanceRate ?? 0}`;
    $("#studentHomeMemCount").textContent = memorization.total ?? 0;
    $("#studentHomeMemAverage").textContent = memorization.averageScore ?? "-";
    $("#studentHomeAttendanceList").innerHTML = (attendance.records || [])
      .slice(0, 10)
      .map(
        (item) =>
          `<tr><td>${esc(fmtDate(item.attendance_date))}</td><td>${esc(item.class_name || "-")}</td><td>${esc(attendanceLabels[item.status] || item.status)}</td><td>${esc(item.note || "-")}</td></tr>`,
      )
      .join("");
    $("#studentHomeMemList").innerHTML = (memorization.records || [])
      .slice(0, 10)
      .map(
        (item) =>
          `<tr><td>${esc(fmtDate(item.entry_date))}</td><td>${item.work_type === "new" ? "Yeni ezber" : "Tekrar"}</td><td>${esc(item.surah || "-")}</td><td>${esc(item.score ?? "-")}</td></tr>`,
      )
      .join("");
  } catch (error) {
    toast(error.message);
  }
}

async function loadTeacherDashboard() {
  try {
    ownTeacherProfile = await api("/api/teacher/me");
    const [classes, students] = await Promise.all([
      api("/api/classes?q=&status=active"),
      api("/api/teacher/me/students"),
    ]);
    $("#teacherWelcome").textContent =
      `Hoş geldiniz, ${ownTeacherProfile.full_name}`;
    $("#teacherClassCount").textContent = classes.length;
    $("#teacherStudentCount").textContent = students.length;
  } catch (error) {
    toast(error.message);
  }
}

init();

/* QR Giris Cikis v10 */
let resolvedAccessToken = "";
function accessTime(v) {
  if (!v) return "-";
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? v
    : new Intl.DateTimeFormat("tr-TR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(d);
}
async function resolveAccessToken() {
  const tokenValue = $("#accessToken").value.trim();
  if (!tokenValue) return toast("QR kodu veya token girin.");
  try {
    const x = await api("/api/access/resolve", {
      method: "POST",
      body: JSON.stringify({ token: tokenValue }),
    });
    resolvedAccessToken = tokenValue;
    $("#accessStudentCard").hidden = false;
    $("#accessStudentName").textContent = x.full_name || "-";
    $("#accessStudentNo").textContent = x.student_no || "-";
    $("#accessLast").textContent = x.last
      ? `${x.last.direction === "in" ? "Giriş" : "Çıkış"} · ${accessTime(x.last.occurred_at)}`
      : "Kayıt yok";
  } catch (e) {
    resolvedAccessToken = "";
    $("#accessStudentCard").hidden = true;
    toast(e.message);
  }
}
async function saveAccess(direction) {
  if (!resolvedAccessToken) return toast("Önce öğrenci QR kodunu doğrulayın.");
  try {
    await api("/api/access/events", {
      method: "POST",
      body: JSON.stringify({
        token: resolvedAccessToken,
        direction,
        method: "personal_qr",
        terminalId: "web-terminal",
        occurredAt: new Date().toISOString(),
      }),
    });
    toast(direction === "in" ? "Giriş kaydedildi." : "Çıkış kaydedildi.");
    await Promise.all([resolveAccessToken(), loadAccessEvents()]);
  } catch (e) {
    toast(e.message);
  }
}
async function loadAccessEvents() {
  if (!$("#accessDate") || !$("#accessSearch")) return;
  const date = $("#accessDate").value,
    q = encodeURIComponent($("#accessSearch").value.trim());
  try {
    const rows = await api(
      `/api/access/events?date=${encodeURIComponent(date)}&q=${q}`,
    );
    $("#accessRows").innerHTML = rows
      .map(
        (x) =>
          `<tr><td>${esc(accessTime(x.occurred_at))}</td><td class="person"><b>${esc(x.full_name)}</b><small>${esc(x.student_no)}</small></td><td><span class="mini-status ${x.direction === "in" ? "present" : "leave"}">${x.direction === "in" ? "Giriş" : "Çıkış"}</span></td><td>${esc(x.method || "-")}</td><td>${x.offline ? "Evet" : "Hayır"}</td></tr>`,
      )
      .join("");
    $("#accessEmpty").hidden = rows.length > 0;
  } catch (e) {
    toast(e.message);
  }
}
async function loadProfileAccess(studentId) {
  const root = $("#profile-access");
  root.innerHTML = '<div class="empty-module">Yükleniyor...</div>';
  try {
    const d = await api(`/api/students/${studentId}/access`),
      r = d.records || [];
    root.innerHTML = `<div class="profile-summary-cards"><article><span>Son giriş</span><b>${d.lastIn ? esc(accessTime(d.lastIn.occurred_at)) : "-"}</b></article><article><span>Son çıkış</span><b>${d.lastOut ? esc(accessTime(d.lastOut.occurred_at)) : "-"}</b></article><article><span>Toplam geçiş</span><b>${esc(r.length)}</b></article></div><div class="profile-table"><table><thead><tr><th>Tarih / Saat</th><th>İşlem</th><th>Yöntem</th><th>Offline</th></tr></thead><tbody>${r.map((x) => `<tr><td>${esc(accessTime(x.occurred_at))}</td><td>${x.direction === "in" ? "Giriş" : "Çıkış"}</td><td>${esc(x.method || "-")}</td><td>${x.offline ? "Evet" : "Hayır"}</td></tr>`).join("")}</tbody></table>${r.length ? "" : '<div class="empty">Giriş/çıkış kaydı bulunmuyor.</div>'}</div>`;
  } catch (e) {
    root.innerHTML = `<div class="empty-module">${esc(e.message)}</div>`;
  }
}
$("#resolveAccess").onclick = resolveAccessToken;
$("#accessIn").onclick = () => saveAccess("in");
$("#accessOut").onclick = () => saveAccess("out");
$("#accessDate").onchange = loadAccessEvents;
let accessTimer;
$("#accessSearch").oninput = () => {
  clearTimeout(accessTimer);
  accessTimer = setTimeout(loadAccessEvents, 300);
};

/* Ogrenci QR Karti v10.3 */
async function loadStudentQrCard() {
  const root = $("#studentQrCard");
  if (!root) return;
  root.innerHTML = '<div class="empty-module">QR hazırlanıyor...</div>';
  try {
    const q = await api("/api/student/me/qr");
    root.innerHTML = `<div class="qr-card"><div class="qr-card-head"><div><span>Öğrenci QR Kodum</span><b>Kapı giriş / çıkış işlemlerinde kullanılır</b></div><span class="badge active">Aktif</span></div><div id="studentQrVisual" class="qr-visual"></div><div class="token-code">${esc(q.token)}</div><button type="button" id="enlargeStudentQr" class="secondary">QR'ı büyüt</button></div>`;
    renderRealQr($("#studentQrVisual"), q.token);
    $("#enlargeStudentQr").onclick = () => openQrLarge(q.token);
  } catch (e) {
    root.innerHTML = `<div class="empty-module">${esc(e.message)}</div>`;
  }
}
function renderQrLike(root, text) {
  // Görsel placeholder: kamera taraması gelene kadar tokeni yüksek kontrastlı kartta tutuyoruz.
  // Bu desen gerçek QR standardı değildir; v10.4 kamera/QR kütüphanesinde gerçek QR üretilecek.
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  const bits = [];
  for (let i = 0; i < 21 * 21; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    bits.push((h >>> 0) & 1);
  }
  root.innerHTML =
    '<div class="qr-grid">' +
    bits
      .map(
        (b, i) =>
          `<i class="${b ? "on" : ""}" style="--r:${Math.floor(i / 21)};--c:${i % 21}"></i>`,
      )
      .join("") +
    "</div><small>Token görünümü</small>";
}
function openQrLarge(token) {
  const d = $("#studentQrDialog");
  if (!d) return;
  $("#studentQrDialogToken").textContent = token;
  renderQrLike($("#studentQrDialogVisual"), token);
  d.showModal();
}
if ($("#closeStudentQrDialog"))
  $("#closeStudentQrDialog").onclick = () => $("#studentQrDialog").close();

/* Kamera QR Okuyucu v10.4 */
let accessCameraStream = null,
  accessScanTimer = null,
  accessDetector = null,
  accessScanning = false;
async function startAccessCamera() {
  const status = $("#cameraStatus"),
    video = $("#accessCamera");
  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent = "Bu tarayıcı kamera erişimini desteklemiyor.";
    return;
  }
  if (!("BarcodeDetector" in window)) {
    status.textContent =
      "Bu tarayıcı yerleşik QR çözmeyi desteklemiyor. Token alanını kullanabilirsiniz.";
    return;
  }
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    if (!formats.includes("qr_code")) {
      status.textContent = "Tarayıcı QR formatını desteklemiyor.";
      return;
    }
    accessDetector = new BarcodeDetector({ formats: ["qr_code"] });
    accessCameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    video.srcObject = accessCameraStream;
    await video.play();
    accessScanning = true;
    status.textContent = "Kamera açık. QR kodu çerçevenin içinde tutun.";
    $("#startCamera").hidden = true;
    $("#stopCamera").hidden = false;
    scanAccessFrame();
  } catch (e) {
    status.textContent = "Kamera açılamadı: " + e.message;
    stopAccessCamera();
  }
}
async function scanAccessFrame() {
  if (!accessScanning || !accessDetector) return;
  const video = $("#accessCamera");
  if (video.readyState >= 2) {
    try {
      const codes = await accessDetector.detect(video);
      const hit = codes.find((x) =>
        String(x.rawValue || "").startsWith("CAV:STUDENT:"),
      );
      if (hit) {
        $("#accessToken").value = hit.rawValue;
        accessScanning = false;
        $("#cameraStatus").textContent = "QR okundu. Öğrenci doğrulanıyor...";
        await resolveAccessToken();
        $("#cameraStatus").textContent = "QR başarıyla okundu.";
        setTimeout(() => {
          if (accessCameraStream) accessScanning = true;
          scanAccessFrame();
        }, 1800);
        return;
      }
    } catch (e) {
      console.debug("QR scan:", e);
    }
  }
  accessScanTimer = setTimeout(scanAccessFrame, 150);
}
function stopAccessCamera() {
  accessScanning = false;
  if (accessScanTimer) {
    clearTimeout(accessScanTimer);
    accessScanTimer = null;
  }
  if (accessCameraStream) {
    accessCameraStream.getTracks().forEach((t) => t.stop());
    accessCameraStream = null;
  }
  const video = $("#accessCamera");
  if (video) video.srcObject = null;
  if ($("#startCamera")) $("#startCamera").hidden = false;
  if ($("#stopCamera")) $("#stopCamera").hidden = true;
  if ($("#cameraStatus")) $("#cameraStatus").textContent = "Kamera kapalı.";
}
if ($("#startCamera")) $("#startCamera").onclick = startAccessCamera;
if ($("#stopCamera")) $("#stopCamera").onclick = stopAccessCamera;
window.addEventListener("pagehide", stopAccessCamera);

/* Gercek QR v10.5 */
function renderRealQr(root, text) {
  if (!root) return;
  if (typeof qrcode === "undefined") {
    root.innerHTML = '<div class="empty-module">QR üretici yüklenemedi.</div>';
    return;
  }
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  root.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}

/* Offline QR Sync v11 */
const OFFLINE_DB = "cav-access-v1",
  OFFLINE_STORE = "events";
function openOfflineDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(OFFLINE_DB, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE))
        db.createObjectStore(OFFLINE_STORE, { keyPath: "id" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function queueOfflineAccess(item) {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE, "readwrite");
    tx.objectStore(OFFLINE_STORE).put(item);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function getOfflineEvents() {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(OFFLINE_STORE).objectStore(OFFLINE_STORE).getAll();
    r.onsuccess = () => resolve(r.result || []);
    r.onerror = () => reject(r.error);
  });
}
async function deleteOfflineEvent(id) {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_STORE, "readwrite");
    tx.objectStore(OFFLINE_STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
async function updateOfflineBadge() {
  if (!$("#offlineQueueCount")) return;
  try {
    const q = await getOfflineEvents();
    $("#offlineQueueCount").textContent = q.length;
    $("#offlineBanner").hidden = navigator.onLine && q.length === 0;
  } catch {}
}
async function syncOfflineAccess() {
  if (!navigator.onLine || !token) return;
  const events = await getOfflineEvents();
  if (!events.length) {
    await updateOfflineBadge();
    return;
  }
  try {
    const r = await api("/api/access/sync", {
      method: "POST",
      body: JSON.stringify({ events }),
    });
    for (const x of r.results || []) if (x.ok) await deleteOfflineEvent(x.id);
    await updateOfflineBadge();
    await loadAccessEvents();
    toast("Offline geçişler senkronize edildi.");
  } catch (e) {
    console.warn("Offline sync:", e);
  }
}
const saveAccessOnline = saveAccess;
saveAccess = async function (direction) {
  if (!resolvedAccessToken) return toast("Önce öğrenci QR kodunu doğrulayın.");
  const item = {
    id: crypto.randomUUID(),
    token: resolvedAccessToken,
    direction,
    method: "personal_qr",
    terminalId: "web-terminal",
    occurredAt: new Date().toISOString(),
    offline: !navigator.onLine,
  };
  if (!navigator.onLine) {
    try {
      await queueOfflineAccess(item);
      toast(
        direction === "in"
          ? "Giriş çevrimdışı kuyruğa alındı."
          : "Çıkış çevrimdışı kuyruğa alındı.",
      );
      await updateOfflineBadge();
    } catch (e) {
      toast("Offline kayıt yapılamadı: " + e.message);
    }
    return;
  }
  try {
    await saveAccessOnline(direction);
  } catch (e) {
    if (!navigator.onLine || /fetch|network/i.test(e.message)) {
      await queueOfflineAccess({ ...item, offline: true });
      toast("Bağlantı kesildi, işlem kuyruğa alındı.");
      await updateOfflineBadge();
    } else throw e;
  }
};
window.addEventListener("online", () => {
  updateOfflineBadge();
  syncOfflineAccess();
});
window.addEventListener("offline", updateOfflineBadge);
updateOfflineBadge();
setTimeout(syncOfflineAccess, 1500);

if ($("#syncOffline")) $("#syncOffline").onclick = syncOfflineAccess;
/* Offline Directory v11.1 */
const DIRECTORY_STORE = "directory",
  META_STORE = "meta";
function openOfflineDbV2() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(OFFLINE_DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORE))
        db.createObjectStore(OFFLINE_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(DIRECTORY_STORE))
        db.createObjectStore(DIRECTORY_STORE, { keyPath: "token" });
      if (!db.objectStoreNames.contains(META_STORE))
        db.createObjectStore(META_STORE, { keyPath: "key" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
openOfflineDb = openOfflineDbV2;
async function cacheOfflineDirectory() {
  if (!navigator.onLine || !token) return;
  try {
    const d = await api("/api/access/directory"),
      db = await openOfflineDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([DIRECTORY_STORE, META_STORE], "readwrite"),
        store = tx.objectStore(DIRECTORY_STORE);
      store.clear();
      for (const x of d.students || []) store.put(x);
      tx.objectStore(META_STORE).put({
        key: "directory",
        generatedAt: d.generatedAt,
        count: (d.students || []).length,
      });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    await updateDirectoryStatus();
  } catch (e) {
    console.warn("Directory cache:", e);
  }
}
async function getOfflineStudent(tokenValue) {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const r = db
      .transaction(DIRECTORY_STORE)
      .objectStore(DIRECTORY_STORE)
      .get(tokenValue);
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}
async function getDirectoryMeta() {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const r = db
      .transaction(META_STORE)
      .objectStore(META_STORE)
      .get("directory");
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}
async function updateDirectoryStatus() {
  if (!$("#directoryStatus")) return;
  try {
    const m = await getDirectoryMeta();
    $("#directoryStatus").textContent = m
      ? `${m.count} öğrenci · ${accessTime(m.generatedAt)}`
      : "Henüz önbellek yok";
    $("#connectionStatus").textContent = navigator.onLine
      ? "Çevrimiçi"
      : "Çevrimdışı";
    $("#connectionStatus").className = navigator.onLine
      ? "badge active"
      : "badge passive";
  } catch {}
}
const resolveAccessOnline = resolveAccessToken;
resolveAccessToken = async function () {
  const tokenValue = $("#accessToken").value.trim();
  if (!tokenValue) return toast("QR kodu veya token girin.");
  if (navigator.onLine) {
    try {
      await resolveAccessOnline();
      return;
    } catch (e) {
      if (!/fetch|network/i.test(String(e.message || e))) throw e;
    }
  }
  try {
    const x = await getOfflineStudent(tokenValue);
    if (!x)
      throw Error(
        "QR yerel öğrenci dizininde bulunamadı. Önce terminali online senkronize edin.",
      );
    resolvedAccessToken = tokenValue;
    $("#accessStudentCard").hidden = false;
    $("#accessStudentName").textContent = x.full_name || "-";
    $("#accessStudentNo").textContent = x.student_no || "-";
    $("#accessLast").textContent =
      "Offline mod · " + (x.class_name || "Sınıf yok");
    toast("Öğrenci yerel dizinden doğrulandı.");
  } catch (e) {
    resolvedAccessToken = "";
    $("#accessStudentCard").hidden = true;
    toast(e.message);
  }
};
window.addEventListener("online", () => {
  cacheOfflineDirectory();
  updateDirectoryStatus();
});
window.addEventListener("offline", updateDirectoryStatus);
setTimeout(() => {
  cacheOfflineDirectory();
  updateDirectoryStatus();
}, 1800);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js")
    .catch((e) => console.warn("SW:", e));
}

/* Offline Failed Fetch Hotfix v11.2 */
const loadAccessEventsOnline = loadAccessEvents;
loadAccessEvents = async function () {
  if (!navigator.onLine) {
    if ($("#accessEmpty")) {
      $("#accessEmpty").hidden = false;
      $("#accessEmpty").textContent =
        "Çevrimdışı mod: sunucudaki geçiş listesi bağlantı gelince yenilenecek.";
    }
    return;
  }
  return loadAccessEventsOnline();
};
const resolveAccessV111 = resolveAccessToken;
resolveAccessToken = async function () {
  const tokenValue = $("#accessToken").value.trim();
  if (!tokenValue) return toast("QR kodu veya token girin.");
  if (!navigator.onLine) {
    try {
      const x = await getOfflineStudent(tokenValue);
      if (!x)
        throw Error(
          "QR yerel öğrenci dizininde bulunamadı. Terminali bir kez çevrimiçi senkronize edin.",
        );
      resolvedAccessToken = tokenValue;
      $("#accessStudentCard").hidden = false;
      $("#accessStudentName").textContent = x.full_name || "-";
      $("#accessStudentNo").textContent = x.student_no || "-";
      $("#accessLast").textContent =
        "Offline mod · " + (x.class_name || "Sınıf yok");
      if ($("#cameraStatus"))
        $("#cameraStatus").textContent = "Öğrenci offline dizinden doğrulandı.";
      return;
    } catch (e) {
      resolvedAccessToken = "";
      $("#accessStudentCard").hidden = true;
      toast(e.message);
      return;
    }
  }
  try {
    return await resolveAccessV111();
  } catch (e) {
    console.warn("Online QR doğrulama başarısız:", e);
    try {
      const x = await getOfflineStudent(tokenValue);
      if (!x) throw e;
      resolvedAccessToken = tokenValue;
      $("#accessStudentCard").hidden = false;
      $("#accessStudentName").textContent = x.full_name || "-";
      $("#accessStudentNo").textContent = x.student_no || "-";
      $("#accessLast").textContent =
        "Yerel dizin · " + (x.class_name || "Sınıf yok");
      return;
    } catch (inner) {
      toast(inner.message || String(inner));
    }
  }
};
if ($("#resolveAccess")) $("#resolveAccess").onclick = resolveAccessToken;
window.addEventListener("offline", () => {
  if ($("#accessEmpty")) {
    $("#accessEmpty").hidden = false;
    $("#accessEmpty").textContent =
      "Çevrimdışı mod: yerel QR dizini ve kuyruk kullanılıyor.";
  }
});

/* Raporlama v12 Safe Step 2 */
const reportStatusLabelsSafe = {
  present: "Katıldı",
  absent: "Gelmedi",
  late: "Geç kaldı",
  excused: "Mazeretli",
  leave: "İzinli",
  active: "Aktif",
  passive: "Pasif",
  graduated: "Mezun",
  left: "Ayrıldı",
};

async function loadReportsSafe() {
  const dateEl = document.querySelector("#reportDate");
  if (!dateEl) return;
  const date = dateEl.value || new Date().toISOString().slice(0, 10);
  dateEl.value = date;
  try {
    const d = await api(
      "/api/reports/dashboard?date=" + encodeURIComponent(date),
    );
    const attendance = Object.fromEntries(
      (d.attendance || []).map((x) => [x.status, Number(x.n) || 0]),
    );
    const access = Object.fromEntries(
      (d.access || []).map((x) => [x.direction, Number(x.n) || 0]),
    );
    document.querySelector("#reportStudents").textContent = d.students ?? 0;
    document.querySelector("#reportTeachers").textContent = d.teachers ?? 0;
    document.querySelector("#reportClasses").textContent = d.classes ?? 0;
    document.querySelector("#reportAttendance").textContent =
      (attendance.present || 0) + (attendance.late || 0);
    document.querySelector("#reportEntries").textContent = access.in || 0;
    document.querySelector("#reportExits").textContent = access.out || 0;
  } catch (e) {
    toast(e.message);
  }
}

function downloadCsvSafe(fileName, rows) {
  if (!rows.length) {
    toast("Dışa aktarılacak kayıt yok.");
    return;
  }
  const keys = Object.keys(rows[0]);
  const quote = (value) =>
    '"' + String(value ?? "").replaceAll('"', '""') + '"';
  const csv =
    "\uFEFF" +
    keys.map(quote).join(";") +
    "\r\n" +
    rows
      .map((row) => keys.map((key) => quote(row[key])).join(";"))
      .join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportStudentsSafe() {
  const rows = await api("/api/reports/students");
  downloadCsvSafe(
    "ogrenciler.csv",
    rows.map((x) => ({
      OgrenciNo: x.student_no,
      AdSoyad: x.full_name,
      Eposta: x.email,
      Telefon: x.phone || "",
      Veli: x.guardian_name || "",
      VeliTelefon: x.guardian_phone || "",
      Sinif: x.class_name || "",
      Donem: x.term || "",
      Durum: reportStatusLabelsSafe[x.status] || x.status,
    })),
  );
}
async function exportAttendanceSafe() {
  const from = document.querySelector("#reportFrom").value,
    to = document.querySelector("#reportTo").value;
  if (!from || !to) {
    toast("Başlangıç ve bitiş tarihi seçin.");
    return;
  }
  const rows = await api(
    "/api/reports/attendance?from=" +
      encodeURIComponent(from) +
      "&to=" +
      encodeURIComponent(to),
  );
  downloadCsvSafe(
    `yoklama_${from}_${to}.csv`,
    rows.map((x) => ({
      Tarih: x.attendance_date,
      Sinif: x.class_name,
      Donem: x.term,
      OgrenciNo: x.student_no,
      AdSoyad: x.full_name,
      Durum: reportStatusLabelsSafe[x.status] || x.status,
      Not: x.note || "",
    })),
  );
}
async function exportAccessSafe() {
  const from = document.querySelector("#reportFrom").value,
    to = document.querySelector("#reportTo").value;
  if (!from || !to) {
    toast("Başlangıç ve bitiş tarihi seçin.");
    return;
  }
  const rows = await api(
    "/api/reports/access?from=" +
      encodeURIComponent(from) +
      "&to=" +
      encodeURIComponent(to),
  );
  downloadCsvSafe(
    `giris_cikis_${from}_${to}.csv`,
    rows.map((x) => ({
      TarihSaat: x.occurred_at,
      OgrenciNo: x.student_no,
      AdSoyad: x.full_name,
      Islem: x.direction === "in" ? "Giriş" : "Çıkış",
      Yontem: x.method,
      Offline: x.offline ? "Evet" : "Hayır",
      Terminal: x.terminal_id,
      Neden: x.reason || "",
    })),
  );
}

const reportsNavSafe = document.querySelector('.nav[data-view="reports"]');
if (reportsNavSafe) reportsNavSafe.addEventListener("click", loadReportsSafe);
const reportDateSafe = document.querySelector("#reportDate");
if (reportDateSafe) reportDateSafe.addEventListener("change", loadReportsSafe);
const exportStudentsBtnSafe = document.querySelector("#exportStudents");
if (exportStudentsBtnSafe)
  exportStudentsBtnSafe.addEventListener("click", () =>
    exportStudentsSafe().catch((e) => toast(e.message)),
  );
const exportAttendanceBtnSafe = document.querySelector("#exportAttendance");
if (exportAttendanceBtnSafe)
  exportAttendanceBtnSafe.addEventListener("click", () =>
    exportAttendanceSafe().catch((e) => toast(e.message)),
  );
const exportAccessBtnSafe = document.querySelector("#exportAccess");
if (exportAccessBtnSafe)
  exportAccessBtnSafe.addEventListener("click", () =>
    exportAccessSafe().catch((e) => toast(e.message)),
  );

/* Guvenlik Terminali v13 */
let securityTerminalMode = "in",
  lastAutoToken = "",
  lastAutoAt = 0;
function setSecurityMode(mode) {
  securityTerminalMode = mode;
  $$(".terminal-mode").forEach((b) =>
    b.classList.toggle("active", b.dataset.mode === mode),
  );
  $("#terminalModeText").textContent =
    mode === "in" ? "GİRİŞ MODU" : "ÇIKIŞ MODU";
  $("#terminalModeText").className = "terminal-mode-title " + mode;
  $("#cameraStatus").textContent =
    mode === "in"
      ? "Okutulan her öğrenci otomatik GİRİŞ kabul edilir."
      : "Okutulan her öğrenci otomatik ÇIKIŞ kabul edilir.";
}
async function processAutoAccess(tokenValue) {
  const now = Date.now();
  if (tokenValue === lastAutoToken && now - lastAutoAt < 3000) return;
  lastAutoToken = tokenValue;
  lastAutoAt = now;
  const payload = {
    id: crypto.randomUUID(),
    token: tokenValue,
    direction: securityTerminalMode,
    terminalId: "security-terminal",
    occurredAt: new Date().toISOString(),
    method: "personal_qr",
  };
  try {
    let result;
    if (!navigator.onLine) {
      await queueOfflineAccess({ ...payload, offline: true });
      result = { student: await getOfflineStudent(tokenValue), offline: true };
      if (!result.student) throw Error("Öğrenci offline dizinde bulunamadı.");
    } else
      result = await api("/api/access/auto", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    const student = result.student;
    if (result.ignored) {
      showTerminalResult(
        student,
        "Aynı işlem 10 saniye içinde tekrar okutuldu, kayıt eklenmedi.",
        "warning",
      );
    } else {
      showTerminalResult(
        student,
        securityTerminalMode === "in" ? "GİRİŞ KAYDEDİLDİ" : "ÇIKIŞ KAYDEDİLDİ",
        result.offline ? "offline" : "success",
      );
      toast(
        result.offline
          ? "İşlem offline kuyruğa alındı."
          : "Geçiş otomatik kaydedildi.",
      );
    }
    await updateOfflineBadge();
    if (navigator.onLine) loadAccessEvents();
  } catch (e) {
    showTerminalResult(null, e.message, "error");
  }
}
function showTerminalResult(student, message, type) {
  const box = $("#terminalResult");
  box.hidden = false;
  box.className = "terminal-result " + type;
  $("#terminalResultTitle").textContent = message;
  $("#terminalResultStudent").textContent = student
    ? `${student.full_name} · ${student.student_no}`
    : "Öğrenci doğrulanamadı";
  setTimeout(() => (box.hidden = true), 4000);
}
async function startAutoCamera() {
  if (!navigator.mediaDevices?.getUserMedia)
    return toast("Kamera desteklenmiyor.");
  if (!("BarcodeDetector" in window))
    return toast("Bu tarayıcı QR kamera çözümünü desteklemiyor.");
  try {
    accessDetector = new BarcodeDetector({ formats: ["qr_code"] });
    accessCameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    const video = $("#accessCamera");
    video.srcObject = accessCameraStream;
    await video.play();
    accessScanning = true;
    $("#startCamera").hidden = true;
    $("#stopCamera").hidden = false;
    scanAutoFrame();
  } catch (e) {
    toast("Kamera açılamadı: " + e.message);
  }
}
async function scanAutoFrame() {
  if (!accessScanning || !accessDetector) return;
  const video = $("#accessCamera");
  if (video.readyState >= 2) {
    try {
      const codes = await accessDetector.detect(video),
        hit = codes.find((x) =>
          String(x.rawValue || "").startsWith("CAV:STUDENT:"),
        );
      if (hit) await processAutoAccess(hit.rawValue);
    } catch (e) {
      console.debug(e);
    }
  }
  accessScanTimer = setTimeout(scanAutoFrame, 180);
}
$$(".terminal-mode").forEach(
  (b) => (b.onclick = () => setSecurityMode(b.dataset.mode)),
);
if ($("#startCamera")) $("#startCamera").onclick = startAutoCamera;
setSecurityMode("in");
async function loadSecurityUsers() {
  const root = $("#securityUserRows");
  if (!root) return;
  try {
    const rows = await api("/api/security-users");
    root.innerHTML = rows
      .map(
        (x) =>
          `<tr><td>${esc(x.full_name)}</td><td>${esc(x.email)}</td><td>${x.active ? "Aktif" : "Pasif"}</td></tr>`,
      )
      .join("");
  } catch (e) {
    toast(e.message);
  }
}
if ($("#newSecurityUser"))
  $("#newSecurityUser").onclick = () => {
    $("#securityForm").reset();
    $("#securityError").textContent = "";
    $("#securityDialog").showModal();
  };
if ($("#closeSecurityDialog"))
  $("#closeSecurityDialog").onclick = $("#cancelSecurityDialog").onclick = () =>
    $("#securityDialog").close();
if ($("#securityForm"))
  $("#securityForm").onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      await api("/api/security-users", {
        method: "POST",
        body: JSON.stringify(body),
      });
      $("#securityDialog").close();
      toast("Güvenlik kullanıcısı oluşturuldu.");
      loadSecurityUsers();
    } catch (x) {
      $("#securityError").textContent = x.message;
    }
  };

/* Guvenlik Terminali v13.1 Onay Penceresi */
function showTerminalResult(student, message, type) {
  const overlay = $("#terminalFeedback");
  if (!overlay) return;
  const ok = type === "success" || type === "offline";
  overlay.className = "terminal-feedback " + (ok ? "approved" : "rejected");
  $("#terminalFeedbackIcon").textContent = ok ? "✓" : "!";
  $("#terminalFeedbackTitle").textContent = ok ? "ONAYLANDI" : "BAŞARISIZ";
  $("#terminalFeedbackAction").textContent = message || "-";
  $("#terminalFeedbackName").textContent =
    student?.full_name || "Öğrenci doğrulanamadı";
  $("#terminalFeedbackNo").textContent = student?.student_no
    ? `Öğrenci No: ${student.student_no}`
    : "-";
  overlay.hidden = false;
  clearTimeout(window.__terminalFeedbackTimer);
  window.__terminalFeedbackTimer = setTimeout(() => {
    overlay.hidden = true;
  }, 2500);
}

/* Guvenlik Terminali v13.2 Kullanilabilirlik */
function terminalTone(success = true) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(success ? 880 : 220, ctx.currentTime);
    if (success) osc.frequency.setValueAtTime(1175, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(
      0.001,
      ctx.currentTime + (success ? 0.24 : 0.42),
    );
    osc.start();
    osc.stop(ctx.currentTime + (success ? 0.25 : 0.43));
    osc.onended = () => ctx.close();
  } catch (e) {
    console.debug("Ses:", e);
  }
}

const showTerminalResultV131 = showTerminalResult;
showTerminalResult = function (student, message, type) {
  showTerminalResultV131(student, message, type);
  terminalTone(type === "success" || type === "offline");
};

const setSecurityModeV13 = setSecurityMode;
setSecurityMode = function (mode) {
  setSecurityModeV13(mode);
  localStorage.setItem("cavSecurityMode", mode);
};

function restoreSecurityMode() {
  const saved = localStorage.getItem("cavSecurityMode");
  if (saved === "in" || saved === "out") setSecurityMode(saved);
}

async function toggleTerminalFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.querySelector("#accessView")?.requestFullscreen();
      $("#terminalFullscreen").textContent = "Tam ekrandan çık";
    } else {
      await document.exitFullscreen();
      $("#terminalFullscreen").textContent = "Tam ekran";
    }
  } catch (e) {
    toast("Tam ekran açılamadı: " + e.message);
  }
}

if ($("#terminalFullscreen"))
  $("#terminalFullscreen").onclick = toggleTerminalFullscreen;
document.addEventListener("fullscreenchange", () => {
  if ($("#terminalFullscreen"))
    $("#terminalFullscreen").textContent = document.fullscreenElement
      ? "Tam ekrandan çık"
      : "Tam ekran";
});

if ($("#accessToken")) {
  $("#accessToken").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const value = event.currentTarget.value.trim();
      if (value) processAutoAccess(value);
      event.currentTarget.select();
    }
  });
}

function applySecurityRoleDetails() {
  const isAdmin = currentUserRole === "admin";
  const adminBox = $(".security-admin");
  if (adminBox) adminBox.hidden = !isAdmin;
  if (isAdmin && typeof loadSecurityUsers === "function") loadSecurityUsers();
  if (currentUserRole === "security") {
    const resolveButton = $("#resolveAccess");
    if (resolveButton) resolveButton.hidden = true;
    const tokenInput = $("#accessToken");
    if (tokenInput)
      tokenInput.placeholder = "QR okutucu tokeni otomatik yazacak";
  }
}

const applyRoleUIV13 = applyRoleUI;
applyRoleUI = function (role) {
  applyRoleUIV13(role);
  setTimeout(applySecurityRoleDetails, 0);
};

restoreSecurityMode();

/* Guvenlik Terminali v13.3 Turnike Akisi */
let terminalSessionCount = 0;
function securityClock() {
  const el = $("#terminalClock");
  if (el)
    el.textContent = new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(new Date());
}
setInterval(securityClock, 1000);
securityClock();

const processAutoAccessV13 = processAutoAccess;
processAutoAccess = async function (tokenValue) {
  const before = terminalSessionCount;
  await processAutoAccessV13(tokenValue);
  // Başarılı işlem bilgisini mevcut sonuç kutusundan okuyup sayaç artır.
  const feedback = $("#terminalFeedback");
  if (feedback && !feedback.hidden && feedback.classList.contains("approved")) {
    terminalSessionCount = before + 1;
    if ($("#terminalSessionCount"))
      $("#terminalSessionCount").textContent = terminalSessionCount;
  }
};

function resetTerminalSession() {
  terminalSessionCount = 0;
  if ($("#terminalSessionCount")) $("#terminalSessionCount").textContent = "0";
  lastAutoToken = "";
  lastAutoAt = 0;
  toast("Terminal oturum sayacı sıfırlandı.");
}
if ($("#resetTerminalSession"))
  $("#resetTerminalSession").onclick = resetTerminalSession;

// Güvenlik hesabında kamera ekranı açıldığında otomatik kamera başlatmayı dene.
async function prepareSecurityTerminal() {
  if (currentUserRole !== "security") return;
  setTimeout(async () => {
    if (!accessCameraStream && $("#startCamera") && !$("#startCamera").hidden) {
      try {
        await startAutoCamera();
      } catch (e) {
        console.debug("Otomatik kamera:", e);
      }
    }
  }, 500);
}
const applyRoleUIV132 = applyRoleUI;
applyRoleUI = function (role) {
  applyRoleUIV132(role);
  setTimeout(prepareSecurityTerminal, 0);
};

/* Guvenlik Terminali v13.4 Manuel Arama */
let manualSelectedStudent = null;
async function searchSecurityStudents() {
  const q = $("#securityStudentSearch").value.trim();
  if (q.length < 2) {
    $("#securitySearchResults").innerHTML =
      '<div class="empty">En az 2 karakter yazın.</div>';
    return;
  }
  try {
    const rows = await api("/api/access/students?q=" + encodeURIComponent(q));
    $("#securitySearchResults").innerHTML = rows.length
      ? rows
          .map(
            (x) =>
              `<button type="button" class="security-student-result" data-id="${esc(x.id)}"><b>${esc(x.full_name)}</b><small>${esc(x.student_no)} · ${esc(x.class_name || "Sınıf yok")}</small><span>${x.status === "active" ? "Aktif" : "Pasif"}</span></button>`,
          )
          .join("")
      : '<div class="empty">Öğrenci bulunamadı.</div>';
    $$(".security-student-result").forEach(
      (b) =>
        (b.onclick = () =>
          selectSecurityStudent(rows.find((x) => x.id === b.dataset.id))),
    );
  } catch (e) {
    toast(e.message);
  }
}
function selectSecurityStudent(x) {
  manualSelectedStudent = x;
  $("#manualStudentCard").hidden = false;
  $("#manualStudentName").textContent = x.full_name || "-";
  $("#manualStudentNo").textContent = x.student_no || "-";
  $("#manualStudentClass").textContent = x.class_name || "Sınıf yok";
  $("#securitySearchResults").innerHTML = "";
}
async function saveManualAccess() {
  if (!manualSelectedStudent) return toast("Önce öğrenci seçin.");
  try {
    const r = await api("/api/access/manual", {
      method: "POST",
      body: JSON.stringify({
        studentId: manualSelectedStudent.id,
        direction: securityTerminalMode,
        terminalId: "security-terminal-manual",
        occurredAt: new Date().toISOString(),
        reason:
          $("#manualAccessReason").value.trim() ||
          "Güvenlik görevlisi manuel kayıt",
      }),
    });
    if (r.ignored) {
      showTerminalResult(
        r.student,
        "Aynı işlem 10 saniye içinde tekrar kaydedilmedi.",
        "warning",
      );
    } else {
      showTerminalResult(
        r.student,
        securityTerminalMode === "in"
          ? "GİRİŞ KAYDEDİLDİ · MANUEL"
          : "ÇIKIŞ KAYDEDİLDİ · MANUEL",
        "success",
      );
      toast("Manuel geçiş kaydedildi.");
    }
    $("#manualAccessReason").value = "";
    manualSelectedStudent = null;
    $("#manualStudentCard").hidden = true;
    $("#securityStudentSearch").value = "";
    if (navigator.onLine) loadAccessEvents();
  } catch (e) {
    showTerminalResult(manualSelectedStudent, e.message, "error");
  }
}
let securitySearchTimer;
if ($("#securityStudentSearch"))
  $("#securityStudentSearch").oninput = () => {
    clearTimeout(securitySearchTimer);
    securitySearchTimer = setTimeout(searchSecurityStudents, 250);
  };
if ($("#saveManualAccess")) $("#saveManualAccess").onclick = saveManualAccess;

/* Operasyon Dashboard v14 Safe */
async function loadTodayDashboardSafe() {
  if (!document.querySelector("#todayStudents")) return;
  try {
    const d = await api("/api/dashboard/today");
    document.querySelector("#todayStudents").textContent =
      d.activeStudents ?? 0;
    document.querySelector("#todayArrived").textContent = d.arrived ?? 0;
    document.querySelector("#todayInside").textContent = d.inside ?? 0;
    document.querySelector("#todayExited").textContent = d.exits ?? 0;
    document.querySelector("#todayNotArrived").textContent = d.notArrived ?? 0;
    document.querySelector("#todayAttendance").textContent =
      (d.attendanceClasses ?? 0) + " / " + (d.classes ?? 0);
    document.querySelector("#todayRecent").innerHTML = (d.recent || [])
      .map(
        (x) =>
          "\x3Ctr\x3E\x3Ctd\x3E" +
          esc(accessTime(x.occurred_at)) +
          '\x3C/td\x3E\x3Ctd class="person"\x3E\x3Cb\x3E' +
          esc(x.full_name) +
          "\x3C/b\x3E\x3Csmall\x3E" +
          esc(x.student_no) +
          "\x3C/small\x3E\x3C/td\x3E\x3Ctd\x3E" +
          (x.direction === "in" ? "Giriş" : "Çıkış") +
          "\x3C/td\x3E\x3Ctd\x3E" +
          (x.method === "manual" ? "Manuel" : "QR") +
          "\x3C/td\x3E\x3C/tr\x3E",
      )
      .join("");
    document.querySelector("#todayAbsent").innerHTML =
      (d.notArrivedStudents || [])
        .map(
          (x) =>
            '\x3Cdiv class="dashboard-person"\x3E\x3Cb\x3E' +
            esc(x.full_name) +
            "\x3C/b\x3E\x3Cspan\x3E" +
            esc(x.student_no) +
            " · " +
            esc(x.class_name || "Sınıf yok") +
            "\x3C/span\x3E\x3C/div\x3E",
        )
        .join("") ||
      '\x3Cdiv class="empty"\x3EBugün gelmeyen öğrenci yok.\x3C/div\x3E';
  } catch (e) {
    toast(e.message);
  }
}
const dashboardNavSafe = document.querySelector('.nav[data-view="dashboard"]');
if (dashboardNavSafe)
  dashboardNavSafe.addEventListener("click", () =>
    setTimeout(loadTodayDashboardSafe, 0),
  );
setTimeout(() => {
  if (document.body.dataset.role === "admin") loadTodayDashboardSafe();
}, 600);

/* Vakif Basvuru Yonetimi v15.1 */
let publicApplications = [];
const applicationLabels = {
  new: "Yeni",
  contacted: "İletişime geçildi",
  registered: "Kayıt oldu",
  closed: "Kapatıldı",
};
function openApplicationsView() {
  $$(".view").forEach((v) => (v.hidden = true));
  $("#applicationsAdminView").hidden = false;
  $$(".nav").forEach((x) => x.classList.remove("active"));
  $("#applicationsAdminNav").classList.add("active");
  $("#pageTitle").textContent = "Başvurular";
  loadPublicApplications();
}
async function loadPublicApplications() {
  try {
    publicApplications = await api("/api/public/applications");
    renderPublicApplications();
  } catch (e) {
    toast(e.message);
  }
}
function renderPublicApplications() {
  const term = $("#applicationSearch").value.trim().toLocaleLowerCase("tr-TR"),
    status = $("#applicationStatus").value;
  const rows = publicApplications.filter(
    (x) =>
      (status === "all" || x.status === status) &&
      (!term ||
        [x.full_name, x.phone, x.email, x.program].some((v) =>
          String(v || "")
            .toLocaleLowerCase("tr-TR")
            .includes(term),
        )),
  );
  const count = (s) => publicApplications.filter((x) => x.status === s).length;
  $("#appNewCount").textContent = count("new");
  $("#appContactCount").textContent = count("contacted");
  $("#appRegisteredCount").textContent = count("registered");
  $("#appClosedCount").textContent = count("closed");
  $("#applicationEmpty").hidden = rows.length > 0;
  $("#applicationCards").innerHTML = rows
    .map(
      (x) =>
        '<article class="application-card"><div class="application-card-head"><div><b>' +
        esc(x.full_name) +
        "</b><span>" +
        esc(x.program) +
        '</span></div><span class="application-badge ' +
        esc(x.status) +
        '">' +
        esc(applicationLabels[x.status] || x.status) +
        "</span></div><dl><dt>Telefon</dt><dd>" +
        esc(x.phone) +
        "</dd><dt>E-posta</dt><dd>" +
        esc(x.email || "-") +
        "</dd><dt>Yaş grubu</dt><dd>" +
        esc(x.age_group || "-") +
        "</dd><dt>Tarih</dt><dd>" +
        esc(fmtDate(x.created_at)) +
        "</dd></dl>" +
        (x.message
          ? '<p class="application-message">' + esc(x.message) + "</p>"
          : "") +
        '<div class="application-actions"><button type="button" class="convert-application" data-id="' +
        esc(x.id) +
        '" data-name="' +
        esc(x.full_name) +
        '">Öğrenciye dönüştür</button><a class="secondary" href="tel:' +
        esc(x.phone.replace(/\\s/g, "")) +
        '">Ara</a><select class="application-status-select" data-id="' +
        esc(x.id) +
        '"><option value="new" ' +
        (x.status === "new" ? "selected" : "") +
        '>Yeni</option><option value="contacted" ' +
        (x.status === "contacted" ? "selected" : "") +
        '>İletişime geçildi</option><option value="registered" ' +
        (x.status === "registered" ? "selected" : "") +
        '>Kayıt oldu</option><option value="closed" ' +
        (x.status === "closed" ? "selected" : "") +
        ">Kapatıldı</option></select></div></article>",
    )
    .join("");
  $$(".application-status-select").forEach(
    (sel) =>
      (sel.onchange = async () => {
        try {
          await api("/api/public/applications/" + sel.dataset.id, {
            method: "PUT",
            body: JSON.stringify({ status: sel.value }),
          });
          const row = publicApplications.find((x) => x.id === sel.dataset.id);
          if (row) row.status = sel.value;
          toast("Başvuru durumu güncellendi.");
          renderPublicApplications();
        } catch (e) {
          toast(e.message);
        }
      }),
  );
}
if ($("#applicationsAdminNav"))
  $("#applicationsAdminNav").onclick = openApplicationsView;
if ($("#refreshApplications"))
  $("#refreshApplications").onclick = loadPublicApplications;
if ($("#applicationSearch"))
  $("#applicationSearch").oninput = renderPublicApplications;
if ($("#applicationStatus"))
  $("#applicationStatus").onchange = renderPublicApplications;
setTimeout(async () => {
  try {
    const me = await api("/api/me");
    if (me.role === "admin") $("#applicationsAdminNav").hidden = false;
  } catch {}
}, 500);

/* Ilk Giris Parola ve Beni Hatirla v15.3 */
function getStoredTokenV153() {
  return localStorage.getItem("token") || sessionStorage.getItem("token");
}
token = getStoredTokenV153();

const loginFormV153 = $("#loginForm");
if (loginFormV153) {
  const originalLogin = loginFormV153.onsubmit;
  loginFormV153.onsubmit = async (event) => {
    event.preventDefault();
    $("#loginError").textContent = "";
    try {
      const payload = Object.fromEntries(new FormData(event.target));
      const remember = Boolean(payload.remember);
      delete payload.remember;
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      token = result.token;
      localStorage.removeItem("token");
      sessionStorage.removeItem("token");
      (remember ? localStorage : sessionStorage).setItem("token", token);
      if (result.user?.mustChangePassword)
        sessionStorage.setItem("mustChangePassword", "1");
      location.reload();
    } catch (error) {
      $("#loginError").textContent = error.message;
    }
  };
}

const logoutV153 = $("#logout");
if (logoutV153)
  logoutV153.onclick = () => {
    localStorage.removeItem("token");
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("mustChangePassword");
    location.reload();
  };

async function enforcePasswordChangeV153() {
  if (!token) return;
  try {
    const me = await api("/api/me");
    if (
      me.mustChangePassword ||
      sessionStorage.getItem("mustChangePassword") === "1"
    ) {
      $("#forcePasswordDialog").showModal();
    }
  } catch {}
}
setTimeout(enforcePasswordChangeV153, 700);

if ($("#forcePasswordForm"))
  $("#forcePasswordForm").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    $("#forcePasswordError").textContent = "";
    if (body.newPassword.length < 8)
      return ($("#forcePasswordError").textContent =
        "Yeni parola en az 8 karakter olmalıdır.");
    if (body.newPassword === "12345678")
      return ($("#forcePasswordError").textContent =
        "Standart parola tekrar kullanılamaz.");
    if (body.newPassword !== body.confirmPassword)
      return ($("#forcePasswordError").textContent =
        "Yeni parolalar eşleşmiyor.");
    try {
      await api("/api/change-initial-password", {
        method: "POST",
        body: JSON.stringify(body),
      });
      sessionStorage.removeItem("mustChangePassword");
      $("#forcePasswordDialog").close();
      toast("Parolanız değiştirildi.");
    } catch (error) {
      $("#forcePasswordError").textContent = error.message;
    }
  };

let convertingApplicationId = null;
function openConvertApplicationV153(id, name) {
  convertingApplicationId = id;
  $("#convertApplicationName").textContent = name;
  $("#convertApplicationForm").reset();
  $("#convertApplicationError").textContent = "";
  $("#convertApplicationDialog").showModal();
}
if ($("#closeConvertApplication"))
  $("#closeConvertApplication").onclick = $(
    "#cancelConvertApplication",
  ).onclick = () => $("#convertApplicationDialog").close();
if ($("#convertApplicationForm"))
  $("#convertApplicationForm").onsubmit = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target));
    $("#convertApplicationError").textContent = "";
    try {
      const result = await api(
        "/api/public/applications/" + convertingApplicationId + "/convert",
        { method: "POST", body: JSON.stringify(body) },
      );
      $("#convertApplicationDialog").close();
      toast("Öğrenci oluşturuldu. İlk parola: 12345678");
      if (typeof loadPublicApplications === "function")
        loadPublicApplications();
    } catch (error) {
      $("#convertApplicationError").textContent = error.message;
    }
  };

document.addEventListener("click", (event) => {
  const button = event.target.closest(".convert-application");
  if (button)
    openConvertApplicationV153(button.dataset.id, button.dataset.name);
});

/* Standart Ilk Parola ve Sifirlama v15.4 */
async function resetAccountPasswordV154(kind, id, name) {
  if (
    !confirm(
      `${name} hesabının parolası 12345678 olarak sıfırlansın mı?\nKullanıcı ilk girişte yeni parola belirlemek zorunda kalacak.`,
    )
  )
    return;
  try {
    await api(`/api/account-reset/${kind}/${id}`, {
      method: "POST",
      body: "{}",
    });
    toast("Parola 12345678 olarak sıfırlandı. İlk girişte değişiklik zorunlu.");
  } catch (e) {
    toast(e.message);
  }
}

if ($("#profileDialog")) {
  const actions = $("#profileDialog .profile-actions");
  if (actions && !$("#resetStudentPassword")) {
    const b = document.createElement("button");
    b.type = "button";
    b.id = "resetStudentPassword";
    b.className = "danger-soft";
    b.textContent = "Parolayı sıfırla";
    b.onclick = () => {
      if (currentProfileId)
        resetAccountPasswordV154(
          "student",
          currentProfileId,
          $("#profileName").textContent,
        );
    };
    actions.prepend(b);
  }
}
if ($("#teacherProfileDialog")) {
  const actions = $("#teacherProfileDialog .profile-actions");
  if (actions && !$("#resetTeacherPassword")) {
    const b = document.createElement("button");
    b.type = "button";
    b.id = "resetTeacherPassword";
    b.className = "danger-soft";
    b.textContent = "Parolayı sıfırla";
    b.onclick = () => {
      if (currentTeacherId)
        resetAccountPasswordV154(
          "teacher",
          currentTeacherId,
          $("#teacherProfileName").textContent,
        );
    };
    actions.prepend(b);
  }
}

function addSecurityResetButtonsV154() {
  $$("#securityUserRows tr").forEach((tr, index) => {
    if (tr.querySelector(".security-reset")) return;
    const row = window.__securityUsersV154?.[index];
    if (!row) return;
    const td = document.createElement("td");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "security-reset danger-soft";
    b.textContent = "Parolayı sıfırla";
    b.onclick = () =>
      resetAccountPasswordV154("security", row.id, row.full_name);
    td.appendChild(b);
    tr.appendChild(td);
  });
}
if (typeof loadSecurityUsers === "function") {
  const originalLoadSecurityUsersV154 = loadSecurityUsers;
  loadSecurityUsers = async function () {
    const root = $("#securityUserRows");
    if (!root) return;
    try {
      const rows = await api("/api/security-users");
      window.__securityUsersV154 = rows;
      root.innerHTML = rows
        .map(
          (x) =>
            `<tr><td>${esc(x.full_name)}</td><td>${esc(x.email)}</td><td>${x.active ? "Aktif" : "Pasif"}</td><td><button type="button" class="security-reset danger-soft" data-id="${esc(x.id)}" data-name="${esc(x.full_name)}">Parolayı sıfırla</button></td></tr>`,
        )
        .join("");
      $$(".security-reset").forEach(
        (b) =>
          (b.onclick = () =>
            resetAccountPasswordV154("security", b.dataset.id, b.dataset.name)),
      );
    } catch (e) {
      toast(e.message);
    }
  };
}
