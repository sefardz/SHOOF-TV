import type { DatabaseAdapter } from './adapter.ts';

const SAMPLE_VTT_EN = `WEBVTT

00:00:01.000 --> 00:00:05.500
Every signal along the coast goes quiet right before midnight.

00:00:06.000 --> 00:00:11.000
We checked the archive ledger twice. Vessel four never cleared the meridian.

00:00:11.500 --> 00:00:17.000
Keep the harbor beacon lit until the morning tide comes in.
`;

const SAMPLE_VTT_AR = `WEBVTT

00:00:01.000 --> 00:00:05.500
تنقطع كل الإشارات على طول الساحل قبل منتصف الليل مباشرة.

00:00:06.000 --> 00:00:11.000
راجعنا سجل الأرشيف مرتين. السفينة الرابعة لم تعبر خط الزوال قط.

00:00:11.500 --> 00:00:17.000
أبقوا منارة الميناء مضاءة حتى يصل مد الصباح.
`;

export const INITIAL_VERSION = '2.4.0';

// Generated visual assets stored in /src/assets/images/
const ART = {
  heroMeridian: '/src/assets/images/hero_dune_noir_1797699469051.jpg',
  heroHarbor: '/src/assets/images/hero_cairo_midnight_1797699466815.jpg',
  posterPass: '/src/assets/images/poster_desert_echo_1797699469900.jpg',
  posterAtrium: '/src/assets/images/poster_glass_tower_1797699468288.jpg',
  posterDeep: '/src/assets/images/poster_red_sea_deep_1797699469983.jpg',
  posterObservatory: '/src/assets/images/poster_northern_line_1797699470993.jpg',
};

export function seedDatabase(db: DatabaseAdapter): { seeded: boolean } {
  const existingRoles = db.get<{ count: number }>('SELECT COUNT(*) as count FROM roles');
  if ((existingRoles?.count ?? 0) > 0) {
    return { seeded: false };
  }

  db.transaction(() => {
    // 1. Roles & Permissions
    db.run(
      'INSERT INTO roles (name, label_en, label_ar, description) VALUES (?, ?, ?, ?)',
      ['admin', 'Administrator', 'مدير النظام', 'Full CMS, user, settings, backup, and update control']
    );
    db.run(
      'INSERT INTO roles (name, label_en, label_ar, description) VALUES (?, ?, ?, ?)',
      ['editor', 'Content Editor', 'محرر محتوى', 'Manage movies, series, episodes, genres, and subtitles']
    );
    db.run(
      'INSERT INTO roles (name, label_en, label_ar, description) VALUES (?, ?, ?, ?)',
      ['viewer', 'Member', 'مشاهد', 'Watch streams, manage favorites, and track watch history']
    );

    const permissions = [
      ['content.manage', 'Manage Catalog', 'إدارة المحتوى'],
      ['users.manage', 'Manage Users', 'إدارة المستخدمين'],
      ['settings.manage', 'Manage Settings', 'إدارة الإعدادات'],
      ['backups.manage', 'Manage Backups', 'إدارة النسخ الاحتياطية'],
      ['updates.manage', 'Manage Updates', 'إدارة التحديثات'],
      ['audit.read', 'View Audit Logs', 'عرض سجلات التدقيق'],
    ];
    for (const [code, en, ar] of permissions) {
      db.run('INSERT INTO permissions (code, label_en, label_ar) VALUES (?, ?, ?)', [code, en, ar]);
    }
    const adminRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['admin'])!;
    const editorRole = db.get<{ id: number }>('SELECT id FROM roles WHERE name = ?', ['editor'])!;
    const allPerms = db.all<{ id: number; code: string }>('SELECT id, code FROM permissions');
    for (const perm of allPerms) {
      db.run('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [adminRole.id, perm.id]);
      if (perm.code === 'content.manage') {
        db.run('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [editorRole.id, perm.id]);
      }
    }

    // 2. Categories
    const categories = [
      ['originals', 'Originals', 'أعمال أصلية', 'Flagship films and series commissioned for SHOOF LIVE.', 'أفلام ومسلسلات حصرية من إنتاج شوف لايف.', 1],
      ['world-cinema', 'World Cinema', 'سينما عالمية', 'Curated festival selections from across regions.', 'مختارات المهرجانات الدولية من مختلف الثقافات.', 2],
      ['documentary', 'Documentaries', 'وثائقيات', 'Deep-dive natural history, architecture, and human stories.', 'أعمال وثائقية في الطبيعة والعمارة وقصص الإنسان.', 3],
      ['classics', 'Modern Classics', 'كلاسيكيات حديثة', 'Restored contemporary dramas and neo-noir thrillers.', 'دراما معاصرة وأفلام تشويق مرممة.', 4],
    ];
    for (const c of categories) {
      db.run(
        'INSERT INTO categories (slug, name_en, name_ar, description_en, description_ar, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
        c
      );
    }

    // 3. Genres
    const genres = [
      ['drama', 'Drama', 'دراما'],
      ['thriller', 'Thriller', 'إثارة'],
      ['mystery', 'Mystery', 'غموض'],
      ['sci-fi', 'Sci-Fi', 'خيال علمي'],
      ['crime', 'Crime', 'جريمة'],
      ['documentary', 'Documentary', 'وثائقي'],
      ['adventure', 'Adventure', 'مغامرة'],
      ['noir', 'Neo-Noir', 'نوار حديث'],
    ];
    for (const g of genres) {
      db.run('INSERT INTO genres (slug, name_en, name_ar) VALUES (?, ?, ?)', g);
    }

    // 4. Directors & Actors
    const directors = [
      ['tariq-mansour', 'Tariq Mansour', 'طارق منصور', 'Coastal architectural filmmaker known for atmospheric pacing.', 'مخرج سينمائي معروف بإيقاعه البصري الهادئ.'],
      ['nadia-haddad', 'Nadia Haddad', 'ناديا حداد', 'Showrunner specializing in nocturnal harbor dramas.', 'كاتبة ومخرجة متخصصة في دراما التحقيق الليلية.'],
      ['karim-farouk', 'Karim Farouk', 'كريم فاروق', 'Underwater cinematographer and marine documentarian.', 'مصور أعماق البحار وصانع وثائقيات بيئية.'],
      ['soren-lind', 'Soren Lind', 'سورين ليند', 'Speculative mystery director blending minimal soundscapes with science.', 'مخرج خيال علمي يمزج الصوتيات الهادئة بالغموض.'],
    ];
    for (const d of directors) {
      db.run('INSERT INTO directors (slug, name_en, name_ar, bio_en, bio_ar) VALUES (?, ?, ?, ?, ?)', d);
    }

    const actors = [
      ['youssef-nasser', 'Youssef Nasser', 'يوسف ناصر'],
      ['layla-khoury', 'Layla Khoury', 'ليلى خوري'],
      ['omar-shafiq', 'Omar Shafiq', 'عمر شفيق'],
      ['rania-salem', 'Rania Salem', 'رانيا سالم'],
      ['henrik-holm', 'Henrik Holm', 'هنريك هولم'],
      ['maya-sabbagh', 'Maya Sabbagh', 'مايا صباغ'],
    ];
    for (const [slug, en, ar] of actors) {
      db.run('INSERT INTO actors (slug, name_en, name_ar) VALUES (?, ?, ?)', [slug, en, ar]);
    }

    const catMap = Object.fromEntries(db.all<{ id: number; slug: string }>('SELECT id, slug FROM categories').map((r) => [r.slug, r.id]));
    const genreMap = Object.fromEntries(db.all<{ id: number; slug: string }>('SELECT id, slug FROM genres').map((r) => [r.slug, r.id]));
    const dirMap = Object.fromEntries(db.all<{ id: number; slug: string }>('SELECT id, slug FROM directors').map((r) => [r.slug, r.id]));
    const actMap = Object.fromEntries(db.all<{ id: number; slug: string }>('SELECT id, slug FROM actors').map((r) => [r.slug, r.id]));

    // 5. Movies (Mix of generated photography + curated typographic palettes for extra catalog rows)
    const movies = [
      {
        slug: 'the-last-meridian',
        title_en: 'The Last Meridian',
        title_ar: 'خط الزوال الأخير',
        synopsis_en: 'When a coastal weather observatory loses radio contact with an unmarked vessel, a retired hydrographer discovers a decades-old chart that redraws the entire shoreline.',
        synopsis_ar: 'عندما يفقد مرصد ساحلي الاتصال بسفينة مجهولة، يكتشف خبير خرائط بحرية متقاعد وثيقة قديمة تعيد رسم ملامح الساحل بأكمله.',
        release_year: 2026,
        duration_minutes: 128,
        age_rating: 'PG-13',
        country: 'Egypt / France',
        language_code: 'en',
        poster_url: ART.posterObservatory,
        backdrop_url: ART.heroMeridian,
        poster_palette: '#1E2733,#09090B,#E89D24',
        category: 'originals',
        director: 'tariq-mansour',
        is_featured: 1,
        views_count: 14820,
        genres: ['drama', 'mystery', 'thriller'],
        cast: [['youssef-nasser', 'Dr. Sami Helmy'], ['layla-khoury', 'Nour Awad']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
      },
      {
        slug: 'limestone-pass',
        title_en: 'Limestone Pass',
        title_ar: 'ممر الحجر الجيري',
        synopsis_en: 'Over a single twilight drive across the high mountain switchbacks, two estranged brothers carry an heirloom watch back to the village they left twenty years ago.',
        synopsis_ar: 'خلال رحلة واحدة عند الغسق عبر ممرات الجبال العالية، يعيد شقيقان متباعدان ساعة عائلية إلى القرية التي غادراها قبل عشرين عاماً.',
        release_year: 2025,
        duration_minutes: 109,
        age_rating: 'PG-13',
        country: 'Jordan',
        language_code: 'ar',
        poster_url: ART.posterPass,
        backdrop_url: ART.posterPass,
        poster_palette: '#262C38,#0C0D12,#E09A43',
        category: 'world-cinema',
        director: 'tariq-mansour',
        is_featured: 0,
        views_count: 9340,
        genres: ['drama', 'adventure'],
        cast: [['omar-shafiq', 'Zaid'], ['rania-salem', 'Salma']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
      },
      {
        slug: 'below-the-trench',
        title_en: 'Below the Trench',
        title_ar: 'تحت الأخدود',
        synopsis_en: 'Marine biologists descend into uncharted Red Sea canyons to film bioluminescent ecosystems surviving beneath the sunlight threshold.',
        synopsis_ar: 'يهبط علماء أحياء بحرية إلى أخاديد غير مستكشفة في البحر الأحمر لتصوير أنظمة بيئية مضيئة حيوية تحت حدود الضوء.',
        release_year: 2026,
        duration_minutes: 84,
        age_rating: 'G',
        country: 'Saudi Arabia / Egypt',
        language_code: 'en',
        poster_url: ART.posterDeep,
        backdrop_url: ART.posterDeep,
        poster_palette: '#0D263A,#070A0F,#D9A648',
        category: 'documentary',
        director: 'karim-farouk',
        is_featured: 0,
        views_count: 11260,
        genres: ['documentary', 'adventure'],
        cast: [['maya-sabbagh', 'Narrator']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
      },
      {
        slug: 'signal-station-zero',
        title_en: 'Signal Station Zero',
        title_ar: 'محطة الإشارة صفر',
        synopsis_en: 'A lone acoustic archivist stationed above the snowline begins receiving time-shifted transmissions recorded inside her own observatory twelve hours later.',
        synopsis_ar: 'تبدأ أخصائية أرشيف صوتي تعمل فوق خط الثلوج في تلقي بثوث زمنية مسجلة داخل مرصدها بعد اثنتي عشرة ساعة.',
        release_year: 2025,
        duration_minutes: 117,
        age_rating: 'PG-13',
        country: 'Norway',
        language_code: 'en',
        poster_url: ART.posterObservatory,
        backdrop_url: ART.posterObservatory,
        poster_palette: '#1B2840,#090B10,#E89D24',
        category: 'originals',
        director: 'soren-lind',
        is_featured: 0,
        views_count: 7890,
        genres: ['sci-fi', 'mystery'],
        cast: [['henrik-holm', 'Mads'], ['layla-khoury', 'Hanna']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
      },
      {
        slug: 'amber-ledger',
        title_en: 'Amber Ledger',
        title_ar: 'دفتر الكهرمان',
        synopsis_en: 'An architectural restorer uncovering hidden correspondence inside a 1960s cinema hall races to save the building from quiet demolition.',
        synopsis_ar: 'تكتشف مرممة معمارية مراسلات سرية داخل قاعة سينما قديمة وتخوض سباقاً لإنقاذ المبنى من الهدم الصامت.',
        release_year: 2024,
        duration_minutes: 102,
        age_rating: 'PG',
        country: 'Morocco',
        language_code: 'ar',
        poster_url: '',
        backdrop_url: '',
        poster_palette: '#2C2115,#0E0B09,#E89D24',
        category: 'classics',
        director: 'tariq-mansour',
        is_featured: 0,
        views_count: 5410,
        genres: ['drama', 'noir'],
        cast: [['rania-salem', 'Amina'], ['youssef-nasser', 'Karim']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      },
      {
        slug: 'salt-and-cedar',
        title_en: 'Salt & Cedar',
        title_ar: 'الملح والأرز',
        synopsis_en: 'Three generations of shipwrights preserve hand-bent wooden hulls as container cranes reshape their quiet eastern harbor.',
        synopsis_ar: 'ثلاثة أجيال من بناة السفن يحافظون على صناعة الهياكل الخشبية اليدوية بينما تعيد الرافعات الحديثة تشكيل الميناء.',
        release_year: 2024,
        duration_minutes: 76,
        age_rating: 'G',
        country: 'Lebanon',
        language_code: 'ar',
        poster_url: '',
        backdrop_url: '',
        poster_palette: '#1B2527,#090C0D,#C79248',
        category: 'documentary',
        director: 'karim-farouk',
        is_featured: 0,
        views_count: 4230,
        genres: ['documentary', 'drama'],
        cast: [['omar-shafiq', 'Self']],
        sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
      },
    ];

    for (const m of movies) {
      const res = db.run(
        `INSERT INTO movies (
          slug, title_en, title_ar, synopsis_en, synopsis_ar, release_year, duration_minutes,
          age_rating, country, language_code, poster_url, backdrop_url, poster_palette,
          category_id, director_id, is_featured, is_published, views_count,
          seo_title_en, seo_title_ar, seo_description_en, seo_description_ar
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        [
          m.slug, m.title_en, m.title_ar, m.synopsis_en, m.synopsis_ar, m.release_year, m.duration_minutes,
          m.age_rating, m.country, m.language_code, m.poster_url, m.backdrop_url, m.poster_palette,
          catMap[m.category], dirMap[m.director], m.is_featured, m.views_count,
          `${m.title_en} (${m.release_year}) – SHOOF LIVE`,
          `${m.title_ar} (${m.release_year}) – شوف لايف`,
          m.synopsis_en.slice(0, 155),
          m.synopsis_ar.slice(0, 155),
        ]
      );
      const movieId = Number(res.lastInsertRowid);
      for (const gSlug of m.genres) {
        db.run('INSERT INTO movie_genres (movie_id, genre_id) VALUES (?, ?)', [movieId, genreMap[gSlug]]);
      }
      for (let i = 0; i < m.cast.length; i++) {
        const [aSlug, role] = m.cast[i];
        db.run(
          'INSERT INTO movie_cast (content_type, content_id, actor_id, character_name, sort_order) VALUES (?, ?, ?, ?, ?)',
          ['movie', movieId, actMap[aSlug], role, i]
        );
      }
      db.run(
        'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, license_note, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['movie', movieId, 'Full HD Stream', '1080p', 'mp4', m.sourceUrl, 'Authorized sample MP4 stream', 1]
      );
      db.run(
        'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, license_note, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['movie', movieId, 'Standard HD', '720p', 'mp4', m.sourceUrl, 'Authorized sample MP4 stream', 0]
      );
      db.run(
        'INSERT INTO subtitles (content_type, content_id, language_code, label, vtt_content, is_default) VALUES (?, ?, ?, ?, ?, ?)',
        ['movie', movieId, 'en', 'English', SAMPLE_VTT_EN, 1]
      );
      db.run(
        'INSERT INTO subtitles (content_type, content_id, language_code, label, vtt_content, is_default) VALUES (?, ?, ?, ?, ?, ?)',
        ['movie', movieId, 'ar', 'العربية', SAMPLE_VTT_AR, 0]
      );
    }

    // 6. TV Series + Seasons + Episodes
    const seriesList = [
      {
        slug: 'harbor-four',
        title_en: 'Night Shift: Harbor 4',
        title_ar: 'المناوبة الليلية: الرصيف ٤',
        synopsis_en: 'An inspector and a maritime dispatcher untangle a web of missing manifests across the rain-soaked docks of Alexandria before sunrise.',
        synopsis_ar: 'يتتبع محقق ومنسقة ملاحة خيوط قوائم شحن مفقودة عبر أرصفة الإسكندرية الممطرة قبل شروق الشمس.',
        release_year: 2026,
        status: 'ongoing',
        age_rating: 'TV-MA',
        country: 'Egypt',
        language_code: 'ar',
        poster_url: ART.posterAtrium,
        backdrop_url: ART.heroHarbor,
        poster_palette: '#181E24,#09090B,#E89D24',
        category: 'originals',
        director: 'nadia-haddad',
        is_featured: 1,
        views_count: 19430,
        genres: ['crime', 'thriller', 'noir'],
        cast: [['youssef-nasser', 'Inspector Tareq'], ['layla-khoury', 'Mona Mansour'], ['omar-shafiq', 'Captain Adly']],
        seasons: [
          {
            season_number: 1,
            title_en: 'Season 1: The Manifest',
            title_ar: 'الموسم الأول: بيان الشحن',
            release_year: 2026,
            episodes: [
              { num: 1, en: 'Low Tide', ar: 'الجزر المنخفض', min: 48, syn_en: 'A container arrives unlogged during a midnight squall.', syn_ar: 'تصل حاوية غير مسجلة خلال عاصفة منتصف الليل.' },
              { num: 2, en: 'Sodium Light', ar: 'ضوء الصوديوم', min: 46, syn_en: 'Dispatcher tapes point to a crane operator who resigned in 2019.', syn_ar: 'تشير تسجيلات المراقبة إلى مشغل رافعة استقال قبل سنوات.' },
              { num: 3, en: 'Pier Seven', ar: 'الرصيف السابع', min: 52, syn_en: 'Tareq tracks the ledger copy to an abandoned customs office.', syn_ar: 'يتعقب طارق نسخة الدفتر إلى مكتب جمارك مهجور.' },
            ],
          },
          {
            season_number: 2,
            title_en: 'Season 2: Open Water',
            title_ar: 'الموسم الثاني: المياه المفتوحة',
            release_year: 2026,
            episodes: [
              { num: 1, en: 'Breakwater', ar: 'كاسر الأمواج', min: 50, syn_en: 'A new maritime auditor arrives with sealed federal orders.', syn_ar: 'يصل مدقق بحري جديد ومعه أوامر مختومة.' },
              { num: 2, en: 'Harbor Fog', ar: 'ضباب الميناء', min: 49, syn_en: 'Radio silence along the outer channel forces an emergency tow.', syn_ar: 'يجبر الصمت اللاسلكي على إطلاق عملية قطر طارئة.' },
            ],
          },
        ],
      },
      {
        slug: 'glass-atrium',
        title_en: 'Glass Atrium',
        title_ar: 'البهو الزجاجي',
        synopsis_en: 'Inside a towering architectural firm, four partners negotiate public monuments and private loyalties while a city-wide blackout reshapes the skyline.',
        synopsis_ar: 'داخل شركة معمارية كبرى، يتفاوض أربعة شركاء على معالم المدينة وولاءاتهم الخاصة وسط انقطاع شامل للكهرباء.',
        release_year: 2025,
        status: 'completed',
        age_rating: 'TV-14',
        country: 'UAE / UK',
        language_code: 'en',
        poster_url: ART.posterAtrium,
        backdrop_url: ART.posterAtrium,
        poster_palette: '#1F1F26,#09090B,#D99A3B',
        category: 'originals',
        director: 'nadia-haddad',
        is_featured: 0,
        views_count: 10540,
        genres: ['drama', 'mystery'],
        cast: [['rania-salem', 'Dina'], ['henrik-holm', 'Jonas']],
        seasons: [
          {
            season_number: 1,
            title_en: 'Season 1',
            title_ar: 'الموسم الأول',
            release_year: 2025,
            episodes: [
              { num: 1, en: 'Blueprints', ar: 'المخططات', min: 44, syn_en: 'A rival consortium bids for the waterfront library.', syn_ar: 'يتنافس تحالف منافس على مشروع المكتبة المطلة على البحر.' },
              { num: 2, en: 'Cantilever', ar: 'الكابولي', min: 45, syn_en: 'Late-night rain traps the design board on the 42nd floor.', syn_ar: 'تحاصر الأمطار مجلس التصميم في الطابق الثاني والأربعين.' },
            ],
          },
        ],
      },
      {
        slug: 'winter-telemetry',
        title_en: 'Winter Telemetry',
        title_ar: 'قياس شتوي',
        synopsis_en: 'Atmospheric engineers across three remote mountain stations piece together a silent drift in satellite synchronization.',
        synopsis_ar: 'يجمع مهندسو الأرصاد في ثلاث محطات جبلية معزولة خيوط انحراف صامت في مزامنة الأقمار الصناعية.',
        release_year: 2025,
        status: 'ongoing',
        age_rating: 'TV-14',
        country: 'Sweden',
        language_code: 'en',
        poster_url: '',
        backdrop_url: '',
        poster_palette: '#17202E,#090A0E,#8BB3D9',
        category: 'world-cinema',
        director: 'soren-lind',
        is_featured: 0,
        views_count: 6720,
        genres: ['sci-fi', 'thriller'],
        cast: [['henrik-holm', 'Erik'], ['maya-sabbagh', 'Sara']],
        seasons: [
          {
            season_number: 1,
            title_en: 'Season 1',
            title_ar: 'الموسم الأول',
            release_year: 2025,
            episodes: [
              { num: 1, en: 'First Drift', ar: 'الانجراف الأول', min: 41, syn_en: 'Station B logs a 400-millisecond anomaly at dawn.', syn_ar: 'تسجل المحطة باء فارقاً زمنياً غريباً عند الفجر.' },
              { num: 2, en: 'Ice Antenna', ar: 'هوائي الجليد', min: 43, syn_en: 'Climbing crews inspect the northern relay dish.', syn_ar: 'تصعد الفرق لفحص طبق الإرسال الشمالي.' },
            ],
          },
        ],
      },
    ];

    for (const s of seriesList) {
      const res = db.run(
        `INSERT INTO series (
          slug, title_en, title_ar, synopsis_en, synopsis_ar, release_year, status,
          age_rating, country, language_code, poster_url, backdrop_url, poster_palette,
          category_id, director_id, is_featured, is_published, views_count,
          seo_title_en, seo_title_ar, seo_description_en, seo_description_ar
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        [
          s.slug, s.title_en, s.title_ar, s.synopsis_en, s.synopsis_ar, s.release_year, s.status,
          s.age_rating, s.country, s.language_code, s.poster_url, s.backdrop_url, s.poster_palette,
          catMap[s.category], dirMap[s.director], s.is_featured, s.views_count,
          `${s.title_en} – SHOOF LIVE`,
          `${s.title_ar} – شوف لايف`,
          s.synopsis_en.slice(0, 155),
          s.synopsis_ar.slice(0, 155),
        ]
      );
      const seriesId = Number(res.lastInsertRowid);
      for (const gSlug of s.genres) {
        db.run('INSERT INTO series_genres (series_id, genre_id) VALUES (?, ?)', [seriesId, genreMap[gSlug]]);
      }
      for (let i = 0; i < s.cast.length; i++) {
        const [aSlug, role] = s.cast[i];
        db.run(
          'INSERT INTO movie_cast (content_type, content_id, actor_id, character_name, sort_order) VALUES (?, ?, ?, ?, ?)',
          ['series', seriesId, actMap[aSlug], role, i]
        );
      }

      for (const sea of s.seasons) {
        const seaRes = db.run(
          'INSERT INTO seasons (series_id, season_number, title_en, title_ar, release_year) VALUES (?, ?, ?, ?, ?)',
          [seriesId, sea.season_number, sea.title_en, sea.title_ar, sea.release_year]
        );
        const seasonId = Number(seaRes.lastInsertRowid);
        for (const ep of sea.episodes) {
          const epSlug = `${s.slug}-s${sea.season_number}e${ep.num}`;
          const epRes = db.run(
            `INSERT INTO episodes (
              series_id, season_id, episode_number, slug, title_en, title_ar,
              synopsis_en, synopsis_ar, duration_minutes, still_url, air_date, views_count, is_published
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [
              seriesId, seasonId, ep.num, epSlug, ep.en, ep.ar,
              ep.syn_en, ep.syn_ar, ep.min, s.backdrop_url, `${s.release_year}-03-0${ep.num}`,
              Math.floor(s.views_count / 4) - ep.num * 210,
            ]
          );
          const epId = Number(epRes.lastInsertRowid);
          db.run(
            'INSERT INTO video_sources (content_type, content_id, label, quality, source_type, source_url, license_note, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            ['episode', epId, 'Full HD Stream', '1080p', 'mp4', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4', 'Authorized sample MP4 stream', 1]
          );
          db.run(
            'INSERT INTO subtitles (content_type, content_id, language_code, label, vtt_content, is_default) VALUES (?, ?, ?, ?, ?, ?)',
            ['episode', epId, 'en', 'English', SAMPLE_VTT_EN, 1]
          );
          db.run(
            'INSERT INTO subtitles (content_type, content_id, language_code, label, vtt_content, is_default) VALUES (?, ?, ?, ?, ?, ?)',
            ['episode', epId, 'ar', 'العربية', SAMPLE_VTT_AR, 0]
          );
        }
      }
    }

    // 7. Default settings
    const defaultSettings: [string, string, string][] = [
      ['site_name', 'SHOOF LIVE', 'general'],
      ['site_tagline_en', 'Curated cinema and series in English & Arabic', 'general'],
      ['site_tagline_ar', 'سينما ومسلسلات منتقاة بالعربية والإنجليزية', 'general'],
      ['site_url', process.env.APP_URL || '', 'general'],
      ['default_lang', 'ar', 'localization'],
      ['rtl_enabled', 'true', 'localization'],
      ['seo_meta_title', 'SHOOF LIVE – Movies & TV Series Streaming Platform', 'seo'],
      ['seo_meta_description', 'Stream curated films, original series, and documentaries in English and Arabic with SHOOF LIVE.', 'seo'],
      ['seo_robots_index', 'true', 'seo'],
      ['player_autoplay', 'false', 'player'],
      ['player_default_quality', '1080p', 'player'],
      ['player_resume_enabled', 'true', 'player'],
      ['upload_max_mb', '25', 'uploads'],
      ['upload_allowed_types', 'image/jpeg,image/png,image/webp,image/avif,text/vtt', 'uploads'],
      ['email_from_name', 'SHOOF LIVE', 'email'],
      ['email_from_address', 'noreply@shoof.example', 'email'],
      ['security_rate_limit_rpm', '120', 'security'],
      ['security_session_ttl_hours', '72', 'security'],
      ['cms_version', INITIAL_VERSION, 'system'],
      ['cms_edition', 'nodejs', 'system'],
      ['db_driver', 'sqlite', 'database'],
    ];
    for (const [k, v, g] of defaultSettings) {
      db.run('INSERT INTO settings (key, value, group_name) VALUES (?, ?, ?)', [k, v, g]);
    }

    // 8. Sample SEO Redirect & Initial Update record
    db.run('INSERT INTO redirects (source_path, target_path, status_code) VALUES (?, ?, ?)', [
      '/watch/meridian',
      '/movie/the-last-meridian',
      301,
    ]);
    db.run(
      'INSERT INTO updates (version, channel, status, checksum, notes_en, notes_ar) VALUES (?, ?, ?, ?, ?, ?)',
      [
        INITIAL_VERSION,
        'stable',
        'applied',
        'sha256:verified-initial-release',
        'Initial Fliqs-inspired SHOOF LIVE release with bilingual RTL/LTR frontend, dual PHP/Node API contract, and 10-step installer.',
        'الإصدار الأول من منصة شوف لايف بواجهة ثنائية اللغة ونظام التثبيت من ١٠ خطوات.',
      ]
    );
  });

  return { seeded: true };
}
