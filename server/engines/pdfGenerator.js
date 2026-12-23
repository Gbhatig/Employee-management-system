const PDFDocument = require('pdfkit');

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function fmtINR(val) {
  return 'Rs. ' + Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function generatePayslipPdfBuffer({ company, run, employee, payslip, lineItems }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const periodLabel = `${MONTH_NAMES[run.period_month]} ${run.period_year}`;

    // Header
    doc.rect(40, 35, 515, 62).fill('#1e293b');
    doc.fillColor('#ffffff').fontSize(16).font('Helvetica-Bold').text(company.name, 55, 48);
    doc.fontSize(9).font('Helvetica').fillColor('#cbd5e1')
      .text(`PAYSLIP FOR ${periodLabel.toUpperCase()}  |  STATUTORY PRESET: ${company.statutory_preset}`, 55, 70);

    // Employee & Attendance Summary Grid
    doc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold').text('EMPLOYEE DETAILS', 40, 112);
    doc.moveTo(40, 126).lineTo(555, 126).strokeColor('#cbd5e1').stroke();

    doc.fontSize(9).font('Helvetica');
    const leftX = 40;
    const rightX = 310;
    let y = 134;
    const rows = [
      [`Employee Name: ${employee.full_name}`, `Employee Code: ${employee.emp_code}`],
      [`Designation: ${employee.designation || 'Staff'}`, `Pay Model: ${employee.pay_model} (${run.divisor_policy})`],
      [`Employment Type: ${employee.employment_type}`, `Bank Account: XXXX${employee.bank_account_last4 || '0000'} (${employee.bank_ifsc || '—'})`],
      [`PAN / Tax ID: ${employee.tax_id_masked || '—'}`, `Daily / Hourly Rate: ${fmtINR(payslip.daily_rate)} / ${fmtINR(payslip.hourly_rate)}`]
    ];
    for (const [l, r] of rows) {
      doc.text(l, leftX, y);
      doc.text(r, rightX, y);
      y += 15;
    }

    // Attendance Summary Bar
    y += 8;
    doc.rect(40, y, 515, 36).fill('#f1f5f9');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8.5);
    doc.text(`Paid Days: ${payslip.paid_days}`, 52, y + 12);
    doc.text(`Present: ${payslip.present_days}`, 132, y + 12);
    doc.text(`Half-Day: ${payslip.half_days}`, 202, y + 12);
    doc.text(`Leave: ${payslip.leave_days}`, 272, y + 12);
    doc.text(`WO/Hol: ${Number(payslip.wo_days) + Number(payslip.holiday_days)}`, 335, y + 12);
    doc.text(`LOP Days: ${payslip.lop_days}`, 405, y + 12);
    doc.text(`OT Hrs: ${payslip.ot_hours}`, 485, y + 12);

    // Earnings & Deductions Table
    y += 52;
    const earnings = lineItems.filter(li => li.category === 'EARNING');
    const deductions = lineItems.filter(li => li.category === 'STATUTORY_DEDUCTION' || li.category === 'OTHER_DEDUCTION');
    const employerItems = lineItems.filter(li => li.is_employer_contribution === 1);

    doc.fontSize(10).font('Helvetica-Bold').fillColor('#0f172a').text('EARNINGS', 40, y);
    doc.text('DEDUCTIONS', 310, y);
    y += 16;
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#94a3b8').stroke();
    y += 8;

    const maxLen = Math.max(earnings.length, deductions.length);
    doc.fontSize(8.5).font('Helvetica');
    for (let i = 0; i < maxLen; i++) {
      if (earnings[i]) {
        doc.fillColor('#0f172a').text(earnings[i].component_name, 40, y, { width: 175 });
        doc.text(fmtINR(earnings[i].amount), 215, y, { width: 80, align: 'right' });
      }
      if (deductions[i]) {
        doc.fillColor('#0f172a').text(deductions[i].component_name, 310, y, { width: 165 });
        doc.text(fmtINR(deductions[i].amount), 475, y, { width: 80, align: 'right' });
      }
      y += 18;
    }

    y += 6;
    doc.moveTo(40, y).lineTo(555, y).strokeColor('#cbd5e1').stroke();
    y += 10;
    doc.fontSize(9.5).font('Helvetica-Bold');
    doc.text('Total Gross Earnings', 40, y);
    doc.text(fmtINR(payslip.gross_pay), 215, y, { width: 80, align: 'right' });
    doc.text('Total Deductions', 310, y);
    doc.text(fmtINR(payslip.total_deductions), 475, y, { width: 80, align: 'right' });

    // Net Pay Highlight Box
    y += 28;
    doc.rect(40, y, 515, 38).fill('#ecfdf5').stroke('#10b981');
    doc.fillColor('#065f46').fontSize(12).font('Helvetica-Bold')
      .text('NET PAYABLE SALARY (BANK TRANSFER)', 55, y + 12);
    doc.fontSize(14).text(fmtINR(payslip.net_pay), 370, y + 11, { width: 170, align: 'right' });

    // Employer Statutory Overhead (CTC Tracking)
    if (employerItems.length > 0) {
      y += 58;
      doc.fillColor('#334155').fontSize(9.5).font('Helvetica-Bold').text('EMPLOYER STATUTORY CONTRIBUTIONS (CTC TRACKING — NOT DEDUCTED FROM NET)', 40, y);
      y += 14;
      doc.moveTo(40, y).lineTo(555, y).strokeColor('#cbd5e1').stroke();
      y += 8;
      doc.fontSize(8.5).font('Helvetica');
      for (const item of employerItems) {
        doc.text(`${item.component_name}  (${item.calculation_note || ''})`, 40, y, { width: 410 });
        doc.text(fmtINR(item.amount), 460, y, { width: 95, align: 'right' });
        y += 16;
      }
      doc.font('Helvetica-Bold').text('Total Employer Statutory Overhead', 40, y + 4);
      doc.text(fmtINR(payslip.employer_statutory_total), 460, y + 4, { width: 95, align: 'right' });
    }

    // Footer & SHA-256 Integrity Hash
    doc.fontSize(7.5).font('Helvetica').fillColor('#64748b')
      .text(`Payroll Run Status: ${run.status}  |  Document Integrity Hash (SHA-256): ${payslip.pdf_snapshot_hash}`, 40, 760, { width: 515 });
    doc.text('This is a system-generated payslip from BioPay HRMS and does not require a physical signature.', 40, 774);

    doc.end();
  });
}

module.exports = { generatePayslipPdfBuffer };
