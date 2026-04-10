#!/usr/bin/env python3
"""
AI Civilization Daily Report Generator
Reads the Minecraft server log, summarises the day with Ollama,
and exports a polished PDF to the Ai Minecraft workspace folder.
"""

import os, re, json, sys, urllib.request
from datetime import datetime, date
from collections import defaultdict

# ── Auto-install dependencies ──────────────────────────────────────
def install(pkg):
    import subprocess
    subprocess.run([sys.executable, '-m', 'pip', 'install', pkg,
                    '--break-system-packages', '-q'], check=False)

try:
    from reportlab.lib.pagesizes import A4
except ImportError:
    install('reportlab')
    from reportlab.lib.pagesizes import A4

from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer,
                                 Table, TableStyle, HRFlowable)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_JUSTIFY

# ── Config ────────────────────────────────────────────────────────
LOG_DIR    = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\logs'
OUTPUT_DIR = r'C:\Users\thebi\Desktop\Ai Minecraft'
OLLAMA_URL = 'http://127.0.0.1:11434/api/chat'
MODEL      = 'llama3.2:1b'

BOT_NAMES = {
    'PixelPete','CaveExplorer','WoodlandWitch','TradeKing99','RedstoneRita',
    'GrumpyGravel','LuckyLlama','ShadowNinja','FarmerFinn','WarriorWendy'
}

DISTRICT_NAMES = {
    'PixelPete':    'Rainbow Tower       (x=60,  z=0)',
    'CaveExplorer': 'Mine Complex        (x=42,  z=42)',
    'WoodlandWitch':'Forest Cottage      (x=0,   z=60)',
    'TradeKing99':  'Grand Market        (x=-42, z=42)',
    'RedstoneRita': 'Tech Laboratory     (x=-60, z=0)',
    'GrumpyGravel': 'Stone Fortress      (x=-42, z=-42)',
    'LuckyLlama':   'Lucky Beacon        (x=0,   z=-60)',
    'ShadowNinja':  'Shadow Temple       (x=42,  z=-42)',
    'FarmerFinn':   'Golden Farm         (x=22,  z=22)',
    'WarriorWendy': 'Battle Arena        (x=-22, z=-22)',
}

EXPECTED_CMDS = {
    'PixelPete':13,'CaveExplorer':12,'WoodlandWitch':17,'TradeKing99':24,
    'RedstoneRita':16,'GrumpyGravel':14,'LuckyLlama':15,'ShadowNinja':13,
    'FarmerFinn':15,'WarriorWendy':16
}

# ── Ollama helper ─────────────────────────────────────────────────
def ask_ollama(prompt, max_tokens=200):
    try:
        body = json.dumps({
            'model': MODEL, 'stream': False,
            'messages': [{'role': 'user', 'content': prompt}],
            'options': {'num_predict': max_tokens}
        }).encode()
        req = urllib.request.Request(
            OLLAMA_URL, data=body,
            headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read()).get('message', {}).get('content', '').strip()
    except Exception as e:
        return f"(AI summary unavailable: {e})"

# ── Log reading ───────────────────────────────────────────────────
def read_log(target_date=None):
    """Read log lines. target_date = 'YYYY-MM-DD' or None for today."""
    # Try latest.log first
    latest = os.path.join(LOG_DIR, 'latest.log')
    if os.path.exists(latest):
        with open(latest, 'r', encoding='utf-8', errors='replace') as f:
            return f.readlines()
    # Try archived log
    if target_date:
        for suffix in ['1','2','3']:
            gz = os.path.join(LOG_DIR, f'{target_date}-{suffix}.log.gz')
            if os.path.exists(gz):
                import gzip
                with gzip.open(gz, 'rt', encoding='utf-8', errors='replace') as f:
                    return f.readlines()
    return []

# ── Log parser ────────────────────────────────────────────────────
def parse_log(lines):
    events = {
        'joins':        [],   # (time, name)
        'leaves':       [],   # (time, name)
        'governor':     [],   # (time, message)
        'bot_chat':     [],   # (time, name, message)
        'player_chat':  [],   # (time, name, message)
        'builds':       defaultdict(list),  # name -> [cmd, ...]
        'treasury':     [],   # (time, gold, stability, threat)
        'advancements': [],   # (time, name, advancement)
        'deaths':       [],   # (time, description)
    }
    seen_gov = set()

    for line in lines:
        line = line.rstrip()
        tm = re.match(r'\[(\d{2}:\d{2}:\d{2})\]', line)
        t = tm.group(1) if tm else '??:??:??'

        # Joins
        if ' joined the game' in line:
            m = re.search(r'INFO\]: (\S+) joined the game', line)
            if m: events['joins'].append((t, m.group(1)))

        # Leaves
        elif 'left the game' in line:
            m = re.search(r'INFO\]: (\S+) left the game', line)
            if m: events['leaves'].append((t, m.group(1)))

        # AI Governor
        elif '[AI-GOV]' in line:
            m = re.search(r'\[AI-GOV\] (.+)', line)
            if m:
                msg = m.group(1).strip()
                key = msg[:80]
                if key not in seen_gov:
                    seen_gov.add(key)
                    events['governor'].append((t, msg))

        # Chat
        elif 'Async Chat Thread' in line and '<' in line:
            m = re.search(r'<(\S+)> (.+)', line)
            if m:
                name, msg = m.group(1), m.group(2).strip()
                if name in BOT_NAMES:
                    events['bot_chat'].append((t, name, msg))
                else:
                    events['player_chat'].append((t, name, msg))

        # Build commands
        elif 'issued server command: /fill' in line or \
             'issued server command: /setblock' in line:
            m = re.search(r'(\S+) issued server command: (.+)', line)
            if m:
                name, cmd = m.group(1), m.group(2).strip()
                if name in BOT_NAMES:
                    events['builds'][name].append(cmd)

        # Treasury
        elif 'Treasury:' in line:
            m = re.search(
                r'Treasury:(\d+)g.*?Stability:(\d+)%.*?Threat:(\d+)%', line)
            if m:
                events['treasury'].append(
                    (t, int(m.group(1)), int(m.group(2)), int(m.group(3))))

        # Advancements
        elif 'has made the advancement' in line:
            m = re.search(
                r'INFO\]: (\S+) has made the advancement \[(.+?)\]', line)
            if m: events['advancements'].append((t, m.group(1), m.group(2)))

        # Deaths
        elif any(x in line for x in
                 ['was slain by','drowned','fell from','burned to death',
                  'was killed by','starved to death']):
            m = re.search(r'INFO\]: (.+)', line)
            if m: events['deaths'].append((t, m.group(1)))

    return events

# ── AI summaries ──────────────────────────────────────────────────
def generate_summaries(events):
    sums = {}

    # 1. Executive summary
    uniq_joins  = set(n for _, n in events['joins'])
    real_players = [p for p in uniq_joins if p not in BOT_NAMES]
    built        = {n: len(cmds) for n, cmds in events['builds'].items() if cmds}
    treasury     = events['treasury'][-1] if events['treasury'] else None
    gov_snips    = '; '.join(m[:100] for _, m in events['governor'][:3]) or 'nothing notable'

    sums['executive'] = ask_ollama(
        f"Write a 3-sentence dramatic news summary of a Minecraft AI social experiment. "
        f"Human players: {', '.join(real_players) or 'none'}. "
        f"10 AI bots are building a civilisation. Bots active today: "
        f"{', '.join(f'{n} ({c} cmds)' for n, c in built.items()) or 'none'}. "
        f"The AI Governor said: {gov_snips}. "
        f"Final treasury: {treasury[1] if treasury else '?'}g. "
        f"Max 70 words. Be vivid and story-like.", 150)

    # 2. Governor summary
    if events['governor']:
        snips = '\n'.join(f"[{t}] {m[:150]}" for t, m in events['governor'][:7])
        sums['governor'] = ask_ollama(
            f"These are decrees from an AI Governor in a Minecraft experiment:\n{snips}\n\n"
            f"Write 2 sentences describing the Governor's leadership style today. "
            f"Max 50 words.", 100)

    # 3. Building progress
    if events['builds']:
        bsummary = '\n'.join(
            f"{n}: {len(cmds)} of {EXPECTED_CMDS.get(n,15)} build commands executed"
            for n, cmds in events['builds'].items())
        sums['builds'] = ask_ollama(
            f"10 AI bots are each building their own district in a Minecraft civilisation.\n"
            f"Today's progress:\n{bsummary}\n\n"
            f"Write 2 exciting sentences about the civilisation taking shape. Max 50 words.", 100)

    # 4. Social highlights
    good_chats = [(n, m) for _, n, m in events['bot_chat']
                  if len(m) > 25 and 'arrived' not in m
                  and 'ready to play' not in m and 'looks around' not in m][:10]
    if good_chats:
        chat_text = '\n'.join(f"{n}: {m}" for n, m in good_chats)
        sums['chat'] = ask_ollama(
            f"These AI citizens had conversations in a Minecraft world today:\n{chat_text}\n\n"
            f"Describe the social dynamics in 2 sentences. Max 50 words.", 100)

    return sums

# ── PDF builder ───────────────────────────────────────────────────
def build_pdf(events, sums, report_date):
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    out_path = os.path.join(OUTPUT_DIR, f'AI-Civilization-Report-{report_date}.pdf')

    doc = SimpleDocTemplate(
        out_path, pagesize=A4,
        leftMargin=1.6*cm, rightMargin=1.6*cm,
        topMargin=1.8*cm, bottomMargin=1.8*cm,
        title=f'AI Civilization Report - {report_date}',
        author='AI Governor System')

    # ── Colour palette ──────────────────────────────────────
    C_DARK  = colors.HexColor('#1a3d1a')   # dark forest green
    C_GOLD  = colors.HexColor('#b8860b')   # dark goldenrod
    C_LGOLD = colors.HexColor('#fdf6dc')   # cream
    C_LGREY = colors.HexColor('#f4f4f4')
    C_MID   = colors.HexColor('#555555')
    C_WHITE = colors.white

    styles = getSampleStyleSheet()

    def sty(name, parent='Normal', **kw):
        return ParagraphStyle(name, parent=styles[parent], **kw)

    S_TITLE    = sty('s_title',    'Title',   fontSize=24, textColor=C_DARK,
                     spaceAfter=2, alignment=TA_CENTER, fontName='Helvetica-Bold')
    S_SUB      = sty('s_sub',      'Normal',  fontSize=10, textColor=C_GOLD,
                     spaceAfter=14, alignment=TA_CENTER, fontName='Helvetica-Oblique')
    S_SECTION  = sty('s_section',  'Heading2',fontSize=13, textColor=C_DARK,
                     spaceBefore=12, spaceAfter=5, fontName='Helvetica-Bold')
    S_BODY     = sty('s_body',     'Normal',  fontSize=9.5, leading=14,
                     spaceAfter=6,  fontName='Helvetica', alignment=TA_JUSTIFY)
    S_ITALIC   = sty('s_italic',   'Normal',  fontSize=9, textColor=C_MID,
                     leading=13, spaceAfter=4, fontName='Helvetica-Oblique')
    S_SMALL    = sty('s_small',    'Normal',  fontSize=8.5, textColor=C_MID,
                     leading=12, spaceAfter=3, fontName='Helvetica')
    S_FOOT     = sty('s_foot',     'Normal',  fontSize=7.5, textColor=C_MID,
                     alignment=TA_CENTER, fontName='Helvetica')

    def hr(color=C_GOLD, thickness=1):
        return HRFlowable(width='100%', thickness=thickness,
                          color=color, spaceAfter=8, spaceBefore=4)

    def section(title):
        return Paragraph(title, S_SECTION)

    story = []

    # ── Masthead ────────────────────────────────────────────
    story.append(Spacer(1, 0.2*cm))
    story.append(Paragraph('AI CIVILIZATION', S_TITLE))
    story.append(Paragraph('Daily Social Experiment Chronicle', S_SUB))
    story.append(Paragraph(
        f'Date: {report_date}  |  Paper 1.21.1  |  '
        f'AI Governor Server  |  10 Autonomous Citizens', S_SUB))
    story.append(hr(C_GOLD, 2))

    # ── Executive Summary ───────────────────────────────────
    if sums.get('executive'):
        story.append(section('Executive Summary'))
        story.append(Paragraph(sums['executive'], S_BODY))
        story.append(Spacer(1, 0.2*cm))

    # ── At-a-Glance Stats ───────────────────────────────────
    story.append(hr(C_GOLD, 0.5))
    story.append(section('Daily Statistics'))

    uniq_joins   = set(n for _, n in events['joins'])
    real_players = sorted(p for p in uniq_joins if p not in BOT_NAMES)
    bots_active  = sorted(p for p in uniq_joins if p in BOT_NAMES)
    total_builds = sum(len(v) for v in events['builds'].values())
    treasury     = events['treasury'][-1] if events['treasury'] else None
    first_t      = events['treasury'][0]  if events['treasury'] else None

    stats = [
        ['Metric', 'Value'],
        ['Human Players Online',
         f"{len(real_players)}  ({', '.join(real_players) or 'none'})"],
        ['AI Citizens Active',   f"{len(bots_active)} / 10"],
        ['Total Build Commands', str(total_builds)],
        ['Bot Chat Messages',    str(len(events['bot_chat']))],
        ['Player Chat Messages', str(len(events['player_chat']))],
        ['Governor Decrees',     str(len(events['governor']))],
        ['Advancements Earned',  str(len(events['advancements']))],
        ['Deaths / Incidents',   str(len(events['deaths']))],
        ['Treasury (start)',     f"{first_t[1]}g" if first_t else 'N/A'],
        ['Treasury (final)',     f"{treasury[1]}g" if treasury else 'N/A'],
        ['Stability',            f"{treasury[2]}%" if treasury else 'N/A'],
        ['Threat Level',         f"{treasury[3]}%" if treasury else 'N/A'],
    ]

    TW = [3.8*cm, 12.5*cm]
    tbl = Table(stats, colWidths=TW)
    tbl.setStyle(TableStyle([
        ('BACKGROUND',   (0,0), (-1,0),  C_DARK),
        ('TEXTCOLOR',    (0,0), (-1,0),  C_WHITE),
        ('FONTNAME',     (0,0), (-1,0),  'Helvetica-Bold'),
        ('FONTSIZE',     (0,0), (-1,0),  9),
        ('ROWBACKGROUNDS',(0,1),(-1,-1), [C_WHITE, C_LGREY]),
        ('FONTNAME',     (0,1), (-1,-1), 'Helvetica'),
        ('FONTSIZE',     (0,1), (-1,-1), 8.5),
        ('FONTNAME',     (0,1), (0,-1),  'Helvetica-Bold'),
        ('TEXTCOLOR',    (0,1), (0,-1),  C_DARK),
        ('GRID',         (0,0), (-1,-1), 0.4, colors.HexColor('#cccccc')),
        ('LEFTPADDING',  (0,0), (-1,-1), 8),
        ('RIGHTPADDING', (0,0), (-1,-1), 8),
        ('TOPPADDING',   (0,0), (-1,-1), 4),
        ('BOTTOMPADDING',(0,0), (-1,-1), 4),
    ]))
    story.append(tbl)
    story.append(Spacer(1, 0.3*cm))

    # ── Governor's Rule ─────────────────────────────────────
    if events['governor']:
        story.append(hr(C_GOLD, 0.5))
        story.append(section("The Governor's Rule"))
        if sums.get('governor'):
            story.append(Paragraph(sums['governor'], S_BODY))
        story.append(Paragraph('Notable Decrees Today:', S_ITALIC))
        for t, msg in events['governor'][:7]:
            short = (msg[:220] + '...') if len(msg) > 220 else msg
            story.append(Paragraph(f'[{t}]  {short}', S_SMALL))
        story.append(Spacer(1, 0.2*cm))

    # ── Civilization Construction ────────────────────────────
    story.append(hr(C_GOLD, 0.5))
    story.append(section('Civilization Construction Progress'))
    if sums.get('builds'):
        story.append(Paragraph(sums['builds'], S_BODY))

    build_rows = [['Bot / Citizen', 'District', 'Cmds Today', 'Progress']]
    for bot in list(BOT_NAMES):
        cmds     = events['builds'].get(bot, [])
        expected = EXPECTED_CMDS.get(bot, 15)
        done     = min(len(cmds), expected)
        pct      = min(100, int(done / expected * 100))
        bar      = ('|' * (pct // 10)).ljust(10, '.')
        status   = f'{bar}  {pct}%'
        build_rows.append([
            bot,
            DISTRICT_NAMES.get(bot, '?'),
            str(len(cmds)),
            status
        ])

    btbl = Table(build_rows, colWidths=[3*cm, 7.5*cm, 2*cm, 3.8*cm])
    btbl.setStyle(TableStyle([
        ('BACKGROUND',    (0,0), (-1,0),  C_DARK),
        ('TEXTCOLOR',     (0,0), (-1,0),  C_WHITE),
        ('FONTNAME',      (0,0), (-1,0),  'Helvetica-Bold'),
        ('FONTSIZE',      (0,0), (-1,0),  8.5),
        ('ROWBACKGROUNDS',(0,1), (-1,-1), [C_WHITE, C_LGREY]),
        ('FONTNAME',      (0,1), (-1,-1), 'Helvetica'),
        ('FONTSIZE',      (0,1), (-1,-1), 8),
        ('FONTNAME',      (3,1), (3,-1),  'Courier'),
        ('TEXTCOLOR',     (3,1), (3,-1),  C_DARK),
        ('GRID',          (0,0), (-1,-1), 0.4, colors.HexColor('#cccccc')),
        ('LEFTPADDING',   (0,0), (-1,-1), 6),
        ('RIGHTPADDING',  (0,0), (-1,-1), 6),
        ('TOPPADDING',    (0,0), (-1,-1), 4),
        ('BOTTOMPADDING', (0,0), (-1,-1), 4),
    ]))
    story.append(btbl)
    story.append(Spacer(1, 0.3*cm))

    # ── Notable Conversations ────────────────────────────────
    good_chats = [(t, n, m) for t, n, m in events['bot_chat']
                  if len(m) > 20 and 'arrived' not in m
                  and 'ready to play' not in m
                  and 'looks around' not in m]

    if good_chats or events['player_chat']:
        story.append(hr(C_GOLD, 0.5))
        story.append(section('Notable Conversations'))
        if sums.get('chat'):
            story.append(Paragraph(sums['chat'], S_BODY))

        # Interleave bot and real player chats by time
        all_chats = [(t, n, m, 'bot')    for t, n, m in good_chats] + \
                    [(t, n, m, 'player') for t, n, m in events['player_chat']]
        all_chats.sort(key=lambda x: x[0])

        for t, name, msg, kind in all_chats[:16]:
            tag  = '[Bot]' if kind == 'bot' else '[You]'
            text = f'<b>[{t}] {tag} {name}:</b>  {msg[:190]}'
            story.append(Paragraph(text, S_SMALL))
        story.append(Spacer(1, 0.2*cm))

    # ── Human Player Section ─────────────────────────────────
    if real_players:
        story.append(hr(C_GOLD, 0.5))
        story.append(section('Human Player Activity'))
        for p in real_players:
            p_joins = sum(1 for _, n in events['joins']  if n == p)
            p_chat  = [(t, m) for t, n, m in events['player_chat'] if n == p]
            story.append(Paragraph(
                f'<b>{p}</b>  —  {p_joins} login session(s), '
                f'{len(p_chat)} chat message(s)', S_BODY))
            for t, m in p_chat[:6]:
                story.append(Paragraph(f'  [{t}]  "{m[:160]}"', S_ITALIC))
        story.append(Spacer(1, 0.2*cm))

    # ── Advancements ─────────────────────────────────────────
    if events['advancements']:
        story.append(hr(C_GOLD, 0.5))
        story.append(section('Advancements & Milestones'))
        for t, name, adv in events['advancements']:
            story.append(Paragraph(
                f'[{t}]  <b>{name}</b>  achieved:  {adv}', S_SMALL))
        story.append(Spacer(1, 0.2*cm))

    # ── Deaths / Incidents ───────────────────────────────────
    if events['deaths']:
        story.append(hr(C_GOLD, 0.5))
        story.append(section('Incidents & Deaths'))
        for t, desc in events['deaths'][:8]:
            story.append(Paragraph(f'[{t}]  {desc[:180]}', S_SMALL))
        story.append(Spacer(1, 0.2*cm))

    # ── Footer ───────────────────────────────────────────────
    story.append(Spacer(1, 0.4*cm))
    story.append(hr(C_GOLD, 1.5))
    story.append(Spacer(1, 0.1*cm))
    story.append(Paragraph(
        f'AI Civilization Daily Report  |  Generated {datetime.now().strftime("%Y-%m-%d %H:%M")}  |  '
        f'Ollama llama3.2:1b  |  Paper 1.21.1  |  10 Autonomous AI Citizens',
        S_FOOT))

    doc.build(story)
    return out_path

# ── Main ──────────────────────────────────────────────────────────
def main():
    report_date = sys.argv[1] if len(sys.argv) > 1 else date.today().strftime('%Y-%m-%d')
    print(f'\n[REPORT] AI Civilization Daily Report  --  {report_date}')
    print('[REPORT] Reading server logs...')
    lines = read_log(report_date)
    print(f'[REPORT] {len(lines)} log lines found')

    print('[REPORT] Parsing events...')
    events = parse_log(lines)
    joins    = len(events['joins'])
    builds   = sum(len(v) for v in events['builds'].values())
    chats    = len(events['bot_chat'])
    print(f'[REPORT] Joins: {joins}  |  Build cmds: {builds}  |  Bot chats: {chats}')

    print('[REPORT] Generating AI summaries via Ollama (this may take ~30s)...')
    sums = generate_summaries(events)

    print('[REPORT] Building PDF...')
    out = build_pdf(events, sums, report_date)
    print(f'[REPORT] Done!  Saved to: {out}')
    return out

if __name__ == '__main__':
    main()
