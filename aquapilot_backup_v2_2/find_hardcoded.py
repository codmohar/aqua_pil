import glob
import os

needles = ['"330"', '"335"', '"J1"', '"P12"', 'Net3_valves.inp']
backend_files = glob.glob('backend/*.py')

print("Searching for hardcoded strings in backend:")
for f in backend_files:
    with open(f, 'r', encoding='utf-8') as fp:
        lines = fp.readlines()
        for idx, line in enumerate(lines):
            # Ignore comments if header
            if idx < 10 and line.strip().startswith('#'):
                continue
            for n in needles:
                if n in line:
                    print(f"  {f}:{idx+1} [found {n}]: {line.strip()[:100]}")
