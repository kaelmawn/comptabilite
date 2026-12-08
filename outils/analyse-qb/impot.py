def calc(net, verbose=True):
    # Cotisations travailleur autonome 2026 (base: revenu net d'entreprise)
    mga, exe = 74600, 3500
    cotisable = max(0, min(net, mga) - exe)
    rrq = cotisable * 0.126            # 10,6 % base + 2 % 1re suppl.
    rrq_base = cotisable * 0.106
    rqap = min(net, 103000) * 0.00764
    fss = 150 if net > 33000 else max(0, (net - 18130) * 0.01)  # ~approx; 150 $ à 60 000 $ selon RQ
    # Déductions (approx.) : moitié de la cotisation de base RRQ + toute la 1re suppl. ; part « employeur » du RQAP
    ded_rrq = rrq_base / 2 + cotisable * 0.02
    ded_rqap = rqap * 0.602 / 1.032
    imposable = net - ded_rrq - ded_rqap
    def palier(x, tr):
        t, prev = 0, 0
        for lim, taux in tr:
            if x > prev: t += (min(x, lim) - prev) * taux
            prev = lim
        return t
    fed_tr = [(58523, .14), (117045, .205), (181440, .26), (258482, .29), (1e12, .33)]
    qc_tr = [(54345, .14), (108680, .19), (132245, .24), (1e12, .2575)]
    fed = palier(imposable, fed_tr) - 0.14 * (16452 + rrq_base / 2 + (rqap - ded_rqap))
    fed = max(0, fed) * (1 - 0.165)            # abattement du Québec
    qc = max(0, palier(imposable, qc_tr) - 0.14 * 18952)
    tot = fed + qc + rrq + rqap + fss
    if verbose:
        for k, v in [("Revenu net d'entreprise", net), ("RRQ", rrq), ("RQAP", rqap), ("FSS", fss),
                     ("Déductions RRQ+RQAP", ded_rrq + ded_rqap), ("Revenu imposable", imposable),
                     ("Impôt fédéral (après abattement)", fed), ("Impôt du Québec", qc), ("TOTAL", tot)]:
            print(f"{k:34} {v:12,.2f}")
    return fed, qc, rrq + rqap + fss, tot

if __name__ == "__main__":
    # Contrôle sur l'exemple de Revenu Québec : revenu imposable 60 000 -> QC 6 029, fédéral 5 171 ; cotisations à 60 000 -> RRQ 7 119, RQAP 458
    print("Contrôle cotisations à 60 000 :", round((60000-3500)*0.126), round(60000*0.00764))
    fedx = (58523*.14 + 1477*.205 - 0.14*16452) * 0.835
    qcx = 54345*.14 + 5655*.19 - 0.14*18952
    print("Contrôle impôt à 60 000 imposable :", round(fedx), round(qcx))
    print()
    calc(54933.96)
