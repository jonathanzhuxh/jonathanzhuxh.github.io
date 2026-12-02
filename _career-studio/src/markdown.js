'use strict';

const CareerMarkdown = (() => {
  function parseFrontmatter(raw) {
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) return { meta: {}, body: raw };
    const meta = {};
    for (const line of match[1].split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const colon = trimmed.indexOf(':');
      if (colon === -1) continue;
      const key = trimmed.slice(0, colon).trim();
      const valStr = trimmed.slice(colon + 1).trim();
      if (!valStr) {
        meta[key] = '';
      } else if (valStr.startsWith('[') && valStr.endsWith(']')) {
        try {
          meta[key] = JSON.parse(valStr);
        } catch {
          meta[key] = valStr
            .slice(1, -1)
            .split(',')
            .map(s => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        }
      } else if ((valStr.startsWith('"') && valStr.endsWith('"')) || (valStr.startsWith("'") && valStr.endsWith("'"))) {
        try {
          meta[key] = JSON.parse(valStr.startsWith("'") ? `"${valStr.slice(1, -1).replace(/"/g, '\\"')}"` : valStr);
        } catch {
          meta[key] = valStr.slice(1, -1);
        }
      } else {
        meta[key] = valStr;
      }
    }
    return { meta, body: match[2] };
  }
  
  function parseSections(body) {
    const sections = {};
    let current = null;
    for (const line of body.split(/\r?\n/)) {
      const h2 = line.match(/^##\s+(.+?)\s*$/);
      if (h2) {
        current = h2[1].trim();
        sections[current] = [];
      } else if (current !== null) {
        sections[current].push(line);
      }
    }
    for (const k of Object.keys(sections)) {
      sections[k] = sections[k].join('\n').trim();
    }
    return sections;
  }
  
  function parseBilingualParagraphs(text) {
    if (!text) return { en: '', zh: '' };
    const blocks = text.split(/\r?\n\s*\r?\n/).map(b => b.trim()).filter(Boolean);
    const enList = [];
    const zhList = [];
    for (const block of blocks) {
      const lines = block.split(/\r?\n/);
      const enLines = [];
      const zhLines = [];
      for (const l of lines) {
        const q = l.match(/^\s*>\s?(.*)$/);
        if (q) zhLines.push(q[1].trim());
        else if (l.trim()) enLines.push(l.trim());
      }
      if (enLines.length) {
        enList.push(enLines.join(' '));
        zhList.push(zhLines.join(' '));
      }
    }
    return { en: enList.join('\n\n'), zh: zhList.join('\n\n') };
  }
  
  function parseBilingualList(text) {
    if (!text) return { en: '', zh: '' };
    const enList = [];
    const zhList = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const bullet = rawLine.match(/^\s*-\s+(.*)$/);
      if (bullet) {
        enList.push(bullet[1].trim());
        zhList.push('');
        continue;
      }
      const quote = rawLine.match(/^\s*>\s?(.*)$/);
      if (quote && enList.length > 0) {
        const idx = zhList.length - 1;
        zhList[idx] = zhList[idx] ? `${zhList[idx]} ${quote[1].trim()}` : quote[1].trim();
      }
    }
    return { en: enList.join('\n'), zh: zhList.join('\n') };
  }
  
  function contactLine(p) {
    return [p.location, p.email, p.phone, p.homepage, p.contactOther]
      .map(x => String(x || '').trim())
      .filter(Boolean)
      .join(' | ');
  }
  
  function educationLine(p) {
    return [
      p.school,
      p.faculty,
      p.degree,
      [p.educationStart, p.educationEnd].filter(Boolean).join(' – '),
      p.educationOther
    ]
      .map(x => String(x || '').trim())
      .filter(Boolean)
      .join(' | ');
  }
  
  function setTrans(translations, key, prop, en, zh) {
    if (!zh) return;
    if (!Object.hasOwn(translations, key)) translations[key] = Object.create(null);
    translations[key][prop] = { en: String(en ?? ''), zh: String(zh) };
  }
  
  
  function readMarkdownDir(files, directory) {
    const prefix = directory + '/';
    return Array.from(files.keys()).filter(name => name.startsWith(prefix)).sort().map(name => {
      const file = name.slice(prefix.length);
      const { meta, body } = parseFrontmatter(files.get(name));
      return { file, meta, sections: parseSections(body) };
    });
  }
  
  async function importFolder(selected) {
    const paths = Array.from(selected, file => [file.webkitRelativePath || file.name, file]);
    const roots = paths.filter(([path]) => /(?:^|\/)profile\.md$/i.test(path));
    const preferred = roots.filter(([path]) => /(?:^|\/)career\/profile\.md$/i.test(path));
    const candidates = preferred.length ? preferred : roots;
    if (candidates.length !== 1) throw new Error('Select the Obsidian career folder containing profile.md.');
    const prefix = candidates[0][0].slice(0, -'profile.md'.length);
    const files = new Map();
    for (const [path, file] of paths) {
      if (!path.startsWith(prefix)) continue;
      const name = path.slice(prefix.length);
      if (name.toLowerCase() !== 'profile.md' && !/^(experience|projects|philosophy)\/[^/_][^/]*\.md$/i.test(name)) continue;
      if (file.size > 2097152) throw new Error('A career Markdown file is too large.');
      const content = (await file.text()).replace(/^\uFEFF/, '');
      if (!/^---\r?\n[\s\S]+?\r?\n---(?:\r?\n|$)/.test(content)) throw new Error('Invalid Markdown front matter: ' + name);
      files.set(name.toLowerCase() === 'profile.md' ? 'profile.md' : name, content);
    }
    if (!files.has('profile.md')) throw new Error('profile.md is required.');
    const serialized = JSON.stringify(Array.from(files).sort(([left],[right]) => left.localeCompare(right)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
    const version = Array.from(new Uint8Array(digest).slice(0, 6), byte => byte.toString(16).padStart(2, '0')).join('');
    return build(files, version);
  }
  
  function build(files, version) {
    const translations = Object.create(null);
    
    // 1. Profile
    const profileRaw = files.get('profile.md');
    const { meta: pm, body: pb } = parseFrontmatter(profileRaw);
    const ps = parseSections(pb);
    
    const summaryBi = parseBilingualParagraphs(ps['Short Summary']);
    const extBi = parseBilingualParagraphs(ps['Extended Professional Profile']);
    const dirBi = parseBilingualParagraphs(ps['Open Directions & Target Roles']);
    const crossBi = parseBilingualParagraphs(ps['Cross-Industry Narrative & Terminology Translation']);
    const boundBi = parseBilingualParagraphs(ps['Boundaries & Deal-Breakers']);
    
    const profile = {
      name: pm.name || '',
      location: pm.location || '',
      email: pm.email || '',
      phone: pm.phone || '',
      homepage: pm.homepage || '',
      contactOther: pm.contactOther || '',
      contact: '',
      school: pm.school || '',
      faculty: pm.faculty || '',
      degree: pm.degree || '',
      educationStart: pm.educationStart || '',
      educationEnd: pm.educationEnd || '',
      educationOther: pm.educationOther || '',
      education: '',
      summary: summaryBi.en,
      extendedSummary: extBi.en,
      skills: pm.skills || '',
      certifications: pm.certifications || '',
      languages: pm.languages || '',
      targetDirections: dirBi.en,
      crossIndustryNarrative: crossBi.en,
      careerBoundaries: boundBi.en
    };
    profile.contact = contactLine(profile);
    profile.education = educationLine(profile);
    
    for (const [prop, zh] of [
      ['name', pm.name_zh],
      ['location', pm.location_zh],
      ['school', pm.school_zh],
      ['faculty', pm.faculty_zh],
      ['degree', pm.degree_zh],
      ['skills', pm.skills_zh],
      ['certifications', pm.certifications_zh],
      ['languages', pm.languages_zh],
      ['summary', summaryBi.zh],
      ['extendedSummary', extBi.zh],
      ['targetDirections', dirBi.zh],
      ['crossIndustryNarrative', crossBi.zh],
      ['careerBoundaries', boundBi.zh]
    ]) {
      setTrans(translations, 'profile', prop, profile[prop], zh);
    }
    
    // 2. Experience
    const experience = readMarkdownDir(files, 'experience').map(({ file, meta, sections }) => {
      const id = meta.id || file.slice(0, -3).replace(/^\d+-/, '');
      const factsBi = parseBilingualList(sections['Facts']);
      const tagsVal = meta.keywords ?? meta.tags ?? '';
      const tagsZh = meta.keywords_zh ?? meta.tags_zh ?? '';
      const record = {
        id,
        company: meta.company || '',
        department: meta.department || '',
        role: meta.role || '',
        dates: meta.dates || '',
        facts: factsBi.en,
        tags: Array.isArray(tagsVal) ? tagsVal.join(', ') : tagsVal,
        source: meta.source || '',
        projectIds: Array.isArray(meta.projects) ? meta.projects : []
      };
      setTrans(translations, id, 'company', record.company, meta.company_zh);
      setTrans(translations, id, 'department', record.department, meta.department_zh);
      setTrans(translations, id, 'role', record.role, meta.role_zh);
      setTrans(translations, id, 'facts', record.facts, factsBi.zh);
      setTrans(translations, id, 'tags', record.tags, Array.isArray(tagsZh) ? tagsZh.join('、') : tagsZh);
      return record;
    });
    
    // 3. Projects
    const projects = readMarkdownDir(files, 'projects').map(({ file, meta, sections }) => {
      const id = meta.id || file.slice(0, -3).replace(/^\d+-/, '');
      const factsBi = parseBilingualList(sections['Facts']);
      const tagsVal = meta.keywords ?? meta.tags ?? '';
      const tagsZh = meta.keywords_zh ?? meta.tags_zh ?? '';
      const record = {
        id,
        name: meta.name || '',
        company: meta.company || '',
        facts: factsBi.en,
        tags: Array.isArray(tagsVal) ? tagsVal.join(', ') : tagsVal,
        source: meta.source || ''
      };
      setTrans(translations, id, 'name', record.name, meta.name_zh);
      setTrans(translations, id, 'company', record.company, meta.company_zh);
      setTrans(translations, id, 'facts', record.facts, factsBi.zh);
      setTrans(translations, id, 'tags', record.tags, Array.isArray(tagsZh) ? tagsZh.join('、') : tagsZh);
      return record;
    });
    
    // 4. Philosophy
    const philosophy = readMarkdownDir(files, 'philosophy').map(({ file, meta, sections }) => {
      const id = meta.id || file.slice(0, -3).replace(/^\d+-/, '');
      const pBi = parseBilingualParagraphs(sections['Principle']);
      const aBi = parseBilingualParagraphs(sections['Application']);
      const record = {
        id,
        name: meta.name || '',
        principle: pBi.en,
        application: aBi.en,
        source: meta.source || ''
      };
      setTrans(translations, id, 'name', record.name, meta.name_zh);
      setTrans(translations, id, 'principle', record.principle, pBi.zh);
      setTrans(translations, id, 'application', record.application, aBi.zh);
      return record;
    });
    
    return {
      version,
      profile,
      experience,
      projects,
      philosophy,
      translations
    };
  }
  
  return { importFolder };
})();
