#!/usr/bin/env node

import { readFileSync, existsSync } from 'fs';
import { syncCheck } from './core/sync.js';
import { validate, inferRules } from './core/validator.js';
import { checkLeaks, installPreCommitHook } from './core/leak.js';
import { generateExample, ensureGitignore } from './core/generator.js';
import { parseEnvFileToMap } from './core/parser.js';
import { red, green, yellow, gray, bold, dim } from './utils/colors.js';

const args = process.argv.slice(2);
const command = args[0];
const ciMode = args.includes('--ci');

function showHelp() {
  console.log(`
  ${bold('dotenv-guard')} — Validate env vars, sync .env files, prevent leaks

  ${bold('Usage:')}
    dotenv-guard <command> [options]

  ${bold('Commands:')}
    sync             Compare .env with .env.example
    validate         Validate env var types (from .env.example hints)
    leak-check       Scan for leaked secrets in git
    init             Create .env.example + update .gitignore
    install-hook     Install git pre-commit hook to block .env commits

  ${bold('Options:')}
    --env <path>     Path to .env file (default: .env)
    --example <path> Path to .env.example (default: .env.example)
    --ci             Output JSON for CI/CD integration
    -h, --help       Show help
    -v, --version    Show version

  ${bold('Programmatic:')}
    import 'dotenv-guard/auto';
    // Auto-check on import
    import { guard } from 'dotenv-guard';  // Manual check
  `);
}

// Arg parse
const envPath = args.includes('--env') ? args[args.indexOf('--env') + 1] : '.env';
const examplePath = args.includes('--example') ? args[args.indexOf('--example') + 1] : '.env.example';

switch (command) {
  case 'sync': {
    try {
      const result = syncCheck(envPath, examplePath);

      if (ciMode) {
        console.log(JSON.stringify({
          success: result.missing.length === 0,
          command: 'sync',
          envPath: result.envPath,
          examplePath: result.examplePath,
          missing: result.missing,
          extra: result.extra,
          synced: result.synced,
          summary: {
            missingCount: result.missing.length,
            extraCount: result.extra.length,
            syncedCount: result.synced.length
          }
        }, null, 2));
      } else {
        console.log('');
        console.log(bold('  dotenv-guard sync'));
        console.log(gray(`  ${result.envPath} ↔ ${result.examplePath}`));
        console.log('');

        if (result.missing.length > 0) {
          console.log(red(`  ✖ Missing (${result.missing.length}):`));
          result.missing.forEach(k => console.log(yellow(`    → ${k}`)));
          console.log('');
        }

        if (result.extra.length > 0) {
          console.log(yellow(`  ⚠ Extra (${result.extra.length}):`));
          result.extra.forEach(k => console.log(gray(`    → ${k}`)));
          console.log('');
        }

        console.log(green(`  ✓ Synced: ${result.synced.length} variables`));

        if (result.missing.length > 0) {
          console.log('');
          console.log(dim(`  Add missing variables to ${result.envPath} to fix.`));
        }
        console.log('');
      }

      process.exit(result.missing.length > 0 ? 1 : 0);
    } catch (err: any) {
      if (ciMode) {
        console.log(JSON.stringify({
          success: false,
          command: 'sync',
          error: err.message
        }, null, 2));
      } else {
        console.error(red(`\n  ✖ ${err.message}\n`));
      }
      process.exit(1);
    }
    break;
  }

  case 'validate': {
    try {
      if (!existsSync(examplePath)) {
        const errorMsg = `${examplePath} not found. Run "dotenv-guard init" first.`;
        if (ciMode) {
          console.log(JSON.stringify({
            success: false,
            command: 'validate',
            error: errorMsg
          }, null, 2));
        } else {
          console.error(red(`\n  ✖ ${errorMsg}\n`));
        }
        process.exit(1);
      }

      const exampleContent = readFileSync(examplePath, 'utf-8');
      const rules = inferRules(exampleContent);

      // Mevcut env değerlerini al
      const envMap = existsSync(envPath) ? parseEnvFileToMap(readFileSync(envPath, 'utf-8')) : new Map();
      const env: Record<string, string | undefined> = {};

      // process.env + .env dosyası birleştir
      for (const rule of rules) {
        env[rule.key] = process.env[rule.key] || envMap.get(rule.key);
      }

      const errors = validate(env, rules);

      if (ciMode) {
        console.log(JSON.stringify({
          success: errors.length === 0,
          command: 'validate',
          totalRules: rules.length,
          errors: errors.map(e => ({
            key: e.key,
            message: e.message,
            value: e.value
          })),
          summary: {
            errorCount: errors.length,
            validCount: rules.length - errors.length
          }
        }, null, 2));
      } else {
        console.log('');
        console.log(bold('  dotenv-guard validate'));
        console.log('');

        if (errors.length === 0) {
          console.log(green(`  ✓ All ${rules.length} variables are valid`));
        } else {
          console.log(red(`  ✖ ${errors.length} validation error(s):`));
          console.log('');
          errors.forEach(e => {
            console.log(`    ${red('✖')} ${bold(e.key)} ${e.message}`);
            if (e.value) console.log(gray(`      current value: "${e.value}"`));
          });
        }
        console.log('');
      }

      process.exit(errors.length > 0 ? 1 : 0);
    } catch (err: any) {
      if (ciMode) {
        console.log(JSON.stringify({
          success: false,
          command: 'validate',
          error: err.message
        }, null, 2));
      } else {
        console.error(red(`\n  ✖ ${err.message}\n`));
      }
      process.exit(1);
    }
    break;
  }

  case 'leak-check': {
    const result = checkLeaks('.');

    if (ciMode) {
      console.log(JSON.stringify({
        success: result.leaks.length === 0,
        command: 'leak-check',
        gitignoreHasEnv: result.gitignoreHasEnv,
        preCommitHookInstalled: result.preCommitHookInstalled,
        leaks: result.leaks.map(l => ({
          file: l.file,
          line: l.line,
          key: l.key,
          severity: l.severity
        })),
        summary: {
          leakCount: result.leaks.length,
          highSeverityCount: result.leaks.filter(l => l.severity === 'high').length,
          mediumSeverityCount: result.leaks.filter(l => l.severity === 'medium').length
        }
      }, null, 2));
    } else {
      console.log('');
      console.log(bold('  dotenv-guard leak-check'));
      console.log('');

      // .gitignore check
      if (result.gitignoreHasEnv) {
        console.log(green('  ✓ .gitignore includes .env'));
      } else {
        console.log(red('  ✖ .gitignore does NOT include .env'));
        console.log(gray('    Run: dotenv-guard init'));
      }

      // Pre-commit hook
      if (result.preCommitHookInstalled) {
        console.log(green('  ✓ Pre-commit hook installed'));
      } else {
        console.log(yellow('  ⚠ No pre-commit hook'));
        console.log(gray('    Run: dotenv-guard install-hook'));
      }

      // Leaks
      if (result.leaks.length === 0) {
        console.log(green('  ✓ No .env files tracked in git'));
      } else {
        console.log(red(`  ✖ ${result.leaks.length} leaked variable(s) in git:`));
        console.log('');
        result.leaks.forEach(l => {
          const icon = l.severity === 'high' ? red('HIGH') : yellow('MED');
          console.log(`    [${icon}] ${l.file}:${l.line} — ${bold(l.key)}`);
        });
        console.log('');
        console.log(dim('  Remove tracked files: git rm --cached .env'));
      }
      console.log('');
    }

    process.exit(result.leaks.length > 0 ? 1 : 0);
    break;
  }

  case 'init': {
    console.log('');
    console.log(bold('  dotenv-guard init'));
    console.log('');

    // .env.example oluştur
    if (existsSync('.env') && !existsSync('.env.example')) {
      generateExample('.env', '.env.example');
      console.log(green('  ✓ Created .env.example from .env'));
    } else if (existsSync('.env.example')) {
      console.log(gray('  • .env.example already exists'));
    } else {
      console.log(yellow('  ⚠ No .env file found — create one first'));
    }

    // .gitignore güncelle
    const updated = ensureGitignore('.');
    if (updated) {
      console.log(green('  ✓ Updated .gitignore with .env entries'));
    } else {
      console.log(gray('  • .gitignore already includes .env'));
    }

    console.log('');
    break;
  }

  case 'install-hook': {
    try {
      installPreCommitHook('.');
      console.log('');
      console.log(green(bold('  ✓ Pre-commit hook installed')));
      console.log(gray('    .env files will be blocked from commits'));
      console.log(gray('    Bypass with: git commit --no-verify'));
      console.log('');
    } catch (err: any) {
      console.error(red(`\n  ✖ ${err.message}\n`));
      process.exit(1);
    }
    break;
  }

  case '-v':
  case '--version':
    console.log('1.0.0');
    break;

  case '-h':
  case '--help':
  case undefined:
    showHelp();
    break;

  default:
    console.error(red(`\n  Unknown command: ${command}`));
    showHelp();
    process.exit(1);
}
