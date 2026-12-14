(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  /* Mobil menü */
  const toggle = $(".menu-toggle");
  const nav = $("#ana-menu");
  toggle.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    toggle.setAttribute("aria-expanded", String(open));
  });
  $$("#ana-menu a").forEach((a) =>
    a.addEventListener("click", () => {
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    })
  );

  /* Kaydırma animasyonu */
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      }),
      { threshold: 0.12 }
    );
    $$(".reveal").forEach((el) => io.observe(el));
  } else {
    $$(".reveal").forEach((el) => el.classList.add("in"));
  }

  /* Yukarı çık */
  const toTop = $("#toTop");
  window.addEventListener("scroll", () => { toTop.hidden = window.scrollY < 600; }, { passive: true });
  toTop.addEventListener("click", () => window.scrollTo({ top: 0 }));

  $("#year").textContent = new Date().getFullYear();

  /* Hizmet ayrıntıları */
  const details = {
    kuran: {
      title: "Kız Kur'an Kursu",
      img: "/vakif/img/kuran-kursu.jpg",
      text: "Kız öğrencilere yönelik, seviye gruplarına ayrılmış düzenli Kur'an eğitimi. Öğrencinin devamı ve ezber gelişimi sistemli olarak takip edilir.",
      list: ["Elif-Ba ve yüzüne okuma", "Tecvid ve tashih", "Sure ezberi ve hafızlık programı", "Değerler ve ahlak eğitimi", "Veli bilgilendirme ve gelişim takibi"],
      program: "Kız Kur'an Kursu",
    },
    yaygin: {
      title: "Yaygın Eğitim Çalışmaları",
      img: "/vakif/img/yaygin-egitim.jpg",
      text: "Farklı yaş gruplarına yönelik dönemlik dersler, seminerler ve eğitim programları.",
      list: ["Temel dini bilgiler", "Siyer ve ahlak dersleri", "Hafta sonu ve tatil programları", "Seminer ve söyleşiler"],
      program: "Yaygın Eğitim Çalışmaları",
    },
    online: {
      title: "Online Kur'an Eğitimi",
      img: "/vakif/img/online-kuran.jpg",
      text: "Yüz yüze derslere katılamayanlar için öğretmen eşliğinde canlı online Kur'an dersleri.",
      list: ["Bireysel veya küçük grup dersleri", "Seviyeye göre planlanan program", "Belirli gün ve saatlerde canlı ders", "Düzenli ödev ve tekrar takibi"],
      program: "Online Kur'an Eğitimi",
    },
    sehbal: {
      title: "Şehbal Hanımlar Merkezi",
      img: "/vakif/img/sehbal.jpg",
      text: "Hanımların ilim, ibadet ve sosyal hayat alanlarında birlikte gelişebileceği buluşma merkezi.",
      list: ["Kur'an ve tecvid grupları", "Sohbet ve seminerler", "Aile ve çocuk eğitimi programları", "Sosyal dayanışma ve gönüllülük"],
      program: "Şehbal Hanımlar Merkezi",
    },
  };

  const dialog = $("#detailDialog");
  $$("[data-detail]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const d = details[btn.dataset.detail];
      if (!d) return;
      $("#detailTitle").textContent = d.title;
      $("#detailText").textContent = d.text;
      $("#detailImg").src = d.img;
      $("#detailImg").alt = d.title;
      $("#detailList").innerHTML = "";
      d.list.forEach((item) => {
        const li = document.createElement("li");
        li.textContent = item;
        $("#detailList").appendChild(li);
      });
      $("#detailApply").dataset.program = d.program;
      dialog.showModal();
    })
  );
  $("#detailClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  /* Başvuru formunda programı otomatik seç */
  const form = $("#applyForm");
  document.addEventListener("click", (e) => {
    const link = e.target.closest("[data-program]");
    if (!link) return;
    form.program.value = link.dataset.program;
    if (dialog.open) dialog.close();
  });

  /* Başvuru gönderimi */
  const status = $("#applyStatus");
  function setStatus(text, type) {
    status.textContent = text;
    status.className = "form-status " + (type || "");
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.consent = form.consent.checked;

    if (!data.program) return setStatus("Lütfen bir program seçin.", "err");
    if (!data.fullName || data.fullName.trim().length < 3) return setStatus("Lütfen ad soyad girin.", "err");
    if (!data.phone || data.phone.replace(/\D/g, "").length < 7) return setStatus("Lütfen geçerli bir telefon girin.", "err");
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return setStatus("E-posta adresi geçersiz.", "err");
    if (!data.consent) return setStatus("Devam etmek için onay kutusunu işaretleyin.", "err");

    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    setStatus("Gönderiliyor...", "");
    try {
      const r = await fetch("/api/public/applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      let j = {};
      try { j = await r.json(); } catch {}
      if (!r.ok) throw new Error(j.error || "Başvuru gönderilemedi.");
      form.reset();
      setStatus("Başvurunuz alındı. En kısa sürede sizinle iletişime geçeceğiz.", "ok");
    } catch (err) {
      setStatus(err.message || "Başvuru gönderilemedi. Lütfen daha sonra tekrar deneyin.", "err");
    } finally {
      button.disabled = false;
    }
  });

  /* İletişim bilgileri */
  const cfg = window.CAV_SITE || {};
  const list = $("#contactList");
  const items = [];
  const add = (label, value, href) => {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.textContent = label;
    li.appendChild(span);
    if (href) {
      const a = document.createElement("a");
      a.href = href; a.textContent = value;
      if (/^https?:/.test(href)) { a.target = "_blank"; a.rel = "noopener"; }
      li.appendChild(a);
    } else {
      const b = document.createElement("b");
      b.textContent = value;
      li.appendChild(b);
    }
    items.push(li);
  };
  if (cfg.phone) add("Telefon", cfg.phone, "tel:" + cfg.phone.replace(/\s/g, ""));
  if (cfg.whatsapp) add("WhatsApp", "+" + cfg.whatsapp, "https://wa.me/" + cfg.whatsapp);
  if (cfg.email) add("E-posta", cfg.email, "mailto:" + cfg.email);
  if (cfg.address) add("Adres", cfg.address, cfg.mapUrl || "");
  if (cfg.workingHours) add("Çalışma saatleri", cfg.workingHours);
  if (cfg.instagram) add("Instagram", cfg.instagram.replace(/^https?:\/\//, ""), cfg.instagram);
  if (!items.length) add("Bilgi", "İletişim bilgileri yakında eklenecektir. Başvuru formu üzerinden bize ulaşabilirsiniz.");
  items.forEach((li) => list.appendChild(li));
})();
