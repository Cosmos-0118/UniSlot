//! Shared UniSlot / SRMIST workbook styling.

use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook, Worksheet, XlsxError};

pub const PRIMARY: u32 = 0x0F172A;
pub const PRIMARY_LIGHT: u32 = 0x1E3A8A;
pub const WHITE: u32 = 0xFFFFFF;
pub const MUTED: u32 = 0x64748B;
pub const ROW_ALT: u32 = 0xF8FAFC;
pub const CLASH_ROW: u32 = 0xFEE2E2;
pub const LATE_ROW: u32 = 0xFDE68A;
/// Day tint bands, Monday..Saturday.
pub const DAY_FILL: [u32; 6] = [0xEFF6FF, 0xF0FDF4, 0xFFFBEB, 0xFDF2F8, 0xEEF2FF, 0xFEF3C7];

pub const COLLEGE: &str = "SRM University · SRMIST";
pub const SESSION: &str = "EVENING SESSION · 5:00–7:00 PM";

#[derive(Clone)]
pub enum Value {
    Text(String),
    Number(f64),
}

impl From<&str> for Value {
    fn from(v: &str) -> Self {
        Value::Text(v.to_string())
    }
}
impl From<String> for Value {
    fn from(v: String) -> Self {
        Value::Text(v)
    }
}
impl From<&String> for Value {
    fn from(v: &String) -> Self {
        Value::Text(v.clone())
    }
}
impl From<usize> for Value {
    fn from(v: usize) -> Self {
        Value::Number(v as f64)
    }
}
impl From<u64> for Value {
    fn from(v: u64) -> Self {
        Value::Number(v as f64)
    }
}
impl From<u32> for Value {
    fn from(v: u32) -> Self {
        Value::Number(f64::from(v))
    }
}

/// Builds a row of cell values from anything convertible.
macro_rules! row {
    ($($v:expr),* $(,)?) => { [$($crate::excel::style::Value::from($v)),*] };
}
pub(crate) use row;

/// Sequential writer for one worksheet; column widths are fixed up front.
pub struct Sheet<'a> {
    pub ws: &'a mut Worksheet,
    pub row: u32,
    columns: u16,
}

impl<'a> Sheet<'a> {
    pub fn add(book: &'a mut Workbook, name: &str, widths: &[f64]) -> Result<Self, XlsxError> {
        let ws = book.add_worksheet();
        ws.set_name(name)?;
        for (i, &width) in widths.iter().enumerate() {
            ws.set_column_width(i as u16, width)?;
        }
        ws.set_landscape();
        ws.set_print_fit_to_pages(1, 0);
        Ok(Sheet { ws, row: 0, columns: widths.len() as u16 })
    }

    fn line(&mut self, text: &str, format: &Format, height: f64) -> Result<(), XlsxError> {
        if self.columns > 1 {
            self.ws.merge_range(self.row, 0, self.row, self.columns - 1, text, format)?;
        } else {
            self.ws.write_string_with_format(self.row, 0, text, format)?;
        }
        self.ws.set_row_height(self.row, height)?;
        self.row += 1;
        Ok(())
    }

    /// UniSlot brand block plus the document title.
    pub fn brand(&mut self, title: &str) -> Result<(), XlsxError> {
        let banner = |size: f64, fill: u32| {
            Format::new()
                .set_bold()
                .set_font_size(size)
                .set_font_color(Color::RGB(WHITE))
                .set_background_color(Color::RGB(fill))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter)
        };
        self.line("UniSlot", &banner(18.0, PRIMARY), 28.0)?;
        self.line(&format!("{COLLEGE}  |  {SESSION}"), &banner(11.0, PRIMARY_LIGHT), 18.0)?;
        self.line(title, &banner(13.0, PRIMARY_LIGHT), 22.0)?;
        self.row += 1;
        Ok(())
    }

    pub fn section(&mut self, title: &str, fill: u32) -> Result<(), XlsxError> {
        let format = Format::new()
            .set_bold()
            .set_font_size(12.0)
            .set_font_color(Color::RGB(PRIMARY))
            .set_background_color(Color::RGB(fill))
            .set_border_bottom(FormatBorder::Medium)
            .set_align(FormatAlign::VerticalCenter);
        self.line(title, &format, 20.0)
    }

    pub fn note(&mut self, text: &str) -> Result<(), XlsxError> {
        let format = Format::new().set_italic().set_font_color(Color::RGB(MUTED)).set_text_wrap();
        self.line(text, &format, 18.0)
    }

    pub fn header(&mut self, labels: &[&str]) -> Result<(), XlsxError> {
        let format = Format::new()
            .set_bold()
            .set_font_color(Color::RGB(WHITE))
            .set_background_color(Color::RGB(PRIMARY))
            .set_border(FormatBorder::Thin)
            .set_align(FormatAlign::Center)
            .set_align(FormatAlign::VerticalCenter)
            .set_text_wrap();
        for (i, label) in labels.iter().enumerate() {
            self.ws.write_string_with_format(self.row, i as u16, *label, &format)?;
        }
        self.row += 1;
        Ok(())
    }

    /// Writes a bordered data row. Text is always stored as a string, never as a formula.
    pub fn data(&mut self, values: &[Value], fill: Option<u32>) -> Result<(), XlsxError> {
        let mut format = Format::new()
            .set_border(FormatBorder::Thin)
            .set_border_color(Color::RGB(0xCBD5E1))
            .set_align(FormatAlign::Top)
            .set_text_wrap();
        if let Some(fill) = fill {
            format = format.set_background_color(Color::RGB(fill));
        }
        for (i, value) in values.iter().enumerate() {
            match value {
                Value::Text(t) => self.ws.write_string_with_format(self.row, i as u16, t, &format)?,
                Value::Number(n) => self.ws.write_number_with_format(self.row, i as u16, *n, &format)?,
            };
        }
        self.row += 1;
        Ok(())
    }

    /// Header row that stays visible and filterable, for flat tables.
    pub fn table_header(&mut self, labels: &[&str]) -> Result<(), XlsxError> {
        self.header(labels)?;
        self.ws.set_freeze_panes(self.row, 0)?;
        self.ws.set_repeat_rows(self.row - 1, self.row - 1)?;
        Ok(())
    }

    pub fn autofilter(&mut self, header_row: u32) -> Result<(), XlsxError> {
        let last = self.row.saturating_sub(1).max(header_row);
        self.ws.autofilter(header_row, 0, last, self.columns - 1)?;
        Ok(())
    }

    pub fn gap(&mut self) {
        self.row += 1;
    }
}

pub fn stripe(index: usize) -> Option<u32> {
    (index % 2 == 1).then_some(ROW_ALT)
}
