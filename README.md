# CAV Kurs Bilgi Sistemi v0.2

Bu sürüm öğrenci yönetimi ekranlarını içerir: listeleme, arama, durum filtresi, ekleme ve düzenleme.

## Mevcut projeye geçiş
1. Eski `.dev.vars` dosyanızı saklayın.
2. Bu paketteki `src`, `public`, `migrations`, `package.json`, `tsconfig.json` ve `wrangler.toml` dosyalarını kullanın.
3. Mevcut veritabanınız yalnızca ilk migration ile oluşturulduysa yeni şema ile uyumludur. Eski `students` tablonuzda `address`, `notes`, `updated_at` yoksa `migrations/0002_student_fields.sql` migrationını çalıştırın.

## Çalıştırma
```powershell
npm install
npm run db:local
npm run dev
```

Mevcut yerel veriyi koruyorsanız yalnızca `npm run dev` yeterlidir; ardından 0002 migrationını uygulayın.
